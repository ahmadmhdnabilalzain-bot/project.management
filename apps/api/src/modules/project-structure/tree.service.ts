import {
  createNodeInputSchema,
  moveNodeInputSchema,
  nodePathSchema,
  renameNodeInputSchema,
  type CreateNodeInput,
  type MoveNodeInput,
  type RenameNodeInput,
  type StructureNode,
  type TreeKind,
} from '@pm/contracts';
import type { PinoLogger } from 'nestjs-pino';
import type { ZodType } from 'zod';
import type { Database } from '../../platform/database/database.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { ProjectStructureError, STRUCTURE_ERROR_REASONS } from './project-structure.errors.js';
import type { ActorContext } from './project-structure.types.js';
import type { NodeRecord, TreeStore } from './tree.repository.js';
import {
  ancestorPaths,
  assertNestingAllowed,
  assertNodeType,
  assertNoCycle,
  childPlacement,
  planRelocation,
  type Relocation,
} from './tree-rules.js';

const TABLE_NAME_BY_KIND = { wbs: 'wbs_nodes', location: 'location_nodes' } as const;

/**
 * One per-project tree (WBS or LBS): create, move, rename, archive and read
 * nodes. Every method runs in the caller's tenant transaction (RLS), and every
 * write takes a per-project advisory lock, so two concurrent structure edits
 * of one project run one after the other and the cycle, nesting and sibling
 * checks below see a stable tree.
 */
export class TreeService {
  constructor(
    private readonly kind: TreeKind,
    private readonly database: Pick<Database, 'withTenant'>,
    private readonly store: TreeStore,
    private readonly logger: Pick<PinoLogger, 'info'>,
  ) {}

  async createNode(
    ctx: ActorContext,
    projectId: string,
    input: CreateNodeInput,
  ): Promise<StructureNode> {
    const data = this.parse(createNodeInputSchema, input);
    if (this.kind === 'location' && data.costCodeId !== null) {
      throw new ProjectStructureError(
        STRUCTURE_ERROR_REASONS.invalidInput,
        'Only WBS nodes carry a cost code.',
      );
    }
    assertNodeType(this.kind, data.nodeType);

    const node = await this.inTenantTransaction(ctx, async (tx) => {
      await this.lockProject(tx, projectId);
      const parent = await this.loadParent(tx, projectId, data.parentId);
      assertNestingAllowed(this.kind, parent, data.nodeType);
      if (parent === null && this.kind === 'wbs') {
        const roots = await this.store.findRoots(tx, projectId);
        if (roots.length > 0) {
          throw new ProjectStructureError(
            STRUCTURE_ERROR_REASONS.rootExists,
            'The project already has a WBS root.',
          );
        }
      }
      const placement = childPlacement(parent, data.code);
      await this.assertPathFree(tx, projectId, placement.path);
      return this.store.insert(tx, {
        tenantId: ctx.tenantId,
        projectId,
        parentId: parent?.id ?? null,
        nodeType: data.nodeType,
        code: data.code,
        nameEn: data.nameEn,
        nameAr: data.nameAr,
        sortOrder: data.sortOrder,
        path: placement.path,
        depth: placement.depth,
        costCodeId: this.kind === 'wbs' ? data.costCodeId : null,
        actorUserId: ctx.actorUserId,
      });
    });
    this.logger.info(
      {
        kind: this.kind,
        nodeId: node.id,
        projectId,
        path: node.path,
        actorUserId: ctx.actorUserId,
      },
      'Structure node created',
    );
    return node;
  }

  /** Moves a node and its whole subtree under `newParentId` (null = to the root level). */
  async moveNode(ctx: ActorContext, nodeId: string, input: MoveNodeInput): Promise<StructureNode> {
    const data = this.parse(moveNodeInputSchema, input);
    return this.relocate(ctx, nodeId, 'moved', (node) => ({
      newParentId: data.newParentId,
      code: node.code,
      nameEn: node.nameEn,
      nameAr: node.nameAr,
      sortOrder: data.sortOrder ?? node.sortOrder,
    }));
  }

  /** Changes names and/or the code. A code change rewrites the path of the node and its subtree. */
  async renameNode(
    ctx: ActorContext,
    nodeId: string,
    input: RenameNodeInput,
  ): Promise<StructureNode> {
    const data = this.parse(renameNodeInputSchema, input);
    return this.relocate(ctx, nodeId, 'renamed', (node) => ({
      newParentId: node.parentId,
      code: data.code ?? node.code,
      nameEn: data.nameEn ?? node.nameEn,
      nameAr: data.nameAr === undefined ? node.nameAr : data.nameAr,
      sortOrder: node.sortOrder,
    }));
  }

  /**
   * Soft-archives a leaf (spec 01 §4.1: entities are soft-deleted, not removed).
   * A node that still has live children is refused (`HAS_CHILDREN`): archive or
   * move the children first. Records that point at the node keep pointing at
   * it, because archiving removes nothing; the modules that own those records
   * decide how to show an archived place or work item.
   */
  async archiveNode(ctx: ActorContext, nodeId: string): Promise<void> {
    const archived = await this.database.withTenant(ctx.tenantId, async (tx) => {
      const found = await this.requireNode(tx, nodeId);
      await this.lockProject(tx, found.projectId);
      const node = await this.requireNode(tx, nodeId);
      if ((await this.store.countChildren(tx, node.id)) > 0) {
        throw new ProjectStructureError(
          STRUCTURE_ERROR_REASONS.hasChildren,
          'The node still has children; archive or move them first.',
        );
      }
      await this.store.archive(tx, node.id, ctx.actorUserId);
      return node;
    });
    this.logger.info(
      {
        kind: this.kind,
        nodeId,
        projectId: archived.projectId,
        path: archived.path,
        actorUserId: ctx.actorUserId,
      },
      'Structure node archived',
    );
  }

  /** The node at `path` and every live node below it (the location scope of a policy grant). */
  async getSubtree(ctx: ActorContext, projectId: string, path: string): Promise<StructureNode[]> {
    const valid = this.parse(nodePathSchema, path);
    return this.database.withTenant(ctx.tenantId, async (tx) => {
      // A project that does not exist, or that row-level security hides, is a 404, not an empty tree.
      await this.requireProject(tx, projectId);
      return this.store.findSubtree(tx, projectId, valid);
    });
  }

  /** Ancestors of a node, root first, excluding the node itself. */
  async getAncestors(ctx: ActorContext, nodeId: string): Promise<StructureNode[]> {
    return this.database.withTenant(ctx.tenantId, async (tx) => {
      const node = await this.requireNode(tx, nodeId);
      return this.store.findByPaths(tx, node.projectId, ancestorPaths(node.path));
    });
  }

  async listChildren(ctx: ActorContext, nodeId: string): Promise<StructureNode[]> {
    return this.database.withTenant(ctx.tenantId, async (tx) => {
      const node = await this.requireNode(tx, nodeId);
      return this.store.findChildren(tx, node.id);
    });
  }

  async listRoots(ctx: ActorContext, projectId: string): Promise<StructureNode[]> {
    return this.database.withTenant(ctx.tenantId, async (tx) => {
      await this.requireProject(tx, projectId);
      return this.store.findRoots(tx, projectId);
    });
  }

  /** Shared by move and rename: both change where (or under which code) a node sits. */
  private async relocate(
    ctx: ActorContext,
    nodeId: string,
    verb: 'moved' | 'renamed',
    desired: (node: NodeRecord) => {
      newParentId: string | null;
      code: string;
      nameEn: string;
      nameAr: string | null;
      sortOrder: number;
    },
  ): Promise<StructureNode> {
    const result = await this.inTenantTransaction(ctx, async (tx) => {
      const found = await this.requireNode(tx, nodeId);
      await this.lockProject(tx, found.projectId);
      const node = await this.requireNode(tx, nodeId);
      const wanted = desired(node);

      const newParent = await this.loadParent(tx, node.projectId, wanted.newParentId);
      assertNoCycle(node, newParent);
      assertNestingAllowed(this.kind, newParent, node.nodeType);

      const deepest = await this.store.deepestDepthInSubtree(tx, node);
      const relocation = planRelocation(node, newParent, wanted.code, deepest);
      const pathChanges = relocation.toPath !== relocation.fromPath;
      if (pathChanges) {
        await this.assertPathFree(tx, node.projectId, relocation.toPath);
        await this.shiftSubtree(tx, ctx, node, relocation);
      }
      const updated = await this.store.update(tx, {
        id: node.id,
        parentId: wanted.newParentId,
        code: wanted.code,
        nameEn: wanted.nameEn,
        nameAr: wanted.nameAr,
        sortOrder: wanted.sortOrder,
        path: relocation.toPath,
        depth: node.depth + relocation.depthDelta,
        actorUserId: ctx.actorUserId,
      });
      return { updated, from: node.path };
    });
    this.logger.info(
      {
        kind: this.kind,
        nodeId,
        projectId: result.updated.projectId,
        fromPath: result.from,
        toPath: result.updated.path,
        actorUserId: ctx.actorUserId,
      },
      `Structure node ${verb}`,
    );
    return result.updated;
  }

  private async shiftSubtree(
    tx: TenantTransaction,
    ctx: ActorContext,
    node: NodeRecord,
    relocation: Relocation,
  ): Promise<void> {
    await this.store.shiftDescendants(tx, {
      projectId: node.projectId,
      fromPath: relocation.fromPath,
      toPath: relocation.toPath,
      depthDelta: relocation.depthDelta,
      actorUserId: ctx.actorUserId,
    });
  }

  /**
   * Runs a write in the tenant transaction and turns the database's own
   * integrity errors, which the service's checks normally catch first, into the
   * same domain errors: a same-path sibling or a second WBS root that slipped
   * past the checks (409), and a project that vanished or was never the
   * tenant's (404). Matched by constraint name, so unrelated failures propagate.
   */
  private async inTenantTransaction<T>(
    ctx: ActorContext,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.database.withTenant(ctx.tenantId, work);
    } catch (error) {
      const table = TABLE_NAME_BY_KIND[this.kind];
      if (isUniqueViolation(error, `${table}_project_path_live_uq`)) {
        throw new ProjectStructureError(
          STRUCTURE_ERROR_REASONS.duplicateCode,
          'A sibling with this code already exists.',
          { cause: error },
        );
      }
      if (this.kind === 'wbs' && isUniqueViolation(error, `${table}_project_root_live_uq`)) {
        throw new ProjectStructureError(
          STRUCTURE_ERROR_REASONS.rootExists,
          'The project already has a WBS root.',
          { cause: error },
        );
      }
      if (isForeignKeyViolation(error, [`${table}_project_fk`])) {
        throw new ProjectStructureError(
          STRUCTURE_ERROR_REASONS.projectNotFound,
          'Project not found.',
          { cause: error },
        );
      }
      throw error;
    }
  }

  private async lockProject(tx: TenantTransaction, projectId: string): Promise<void> {
    await this.requireProject(tx, projectId);
    await this.store.lockProjectTree(tx, projectId);
  }

  private async requireProject(tx: TenantTransaction, projectId: string): Promise<void> {
    if (!(await this.store.projectExists(tx, projectId))) {
      throw new ProjectStructureError(
        STRUCTURE_ERROR_REASONS.projectNotFound,
        'Project not found.',
      );
    }
  }

  private async requireNode(tx: TenantTransaction, nodeId: string): Promise<NodeRecord> {
    const node = await this.store.findById(tx, nodeId);
    if (node === null) {
      throw new ProjectStructureError(STRUCTURE_ERROR_REASONS.nodeNotFound, 'Node not found.');
    }
    return node;
  }

  /** The parent must exist in this project (and tenant, by RLS). A parent in another project reads as not found. */
  private async loadParent(
    tx: TenantTransaction,
    projectId: string,
    parentId: string | null,
  ): Promise<NodeRecord | null> {
    if (parentId === null) {
      return null;
    }
    const parent = await this.store.findById(tx, parentId);
    if (parent?.projectId !== projectId) {
      throw new ProjectStructureError(
        STRUCTURE_ERROR_REASONS.referenceInvalid,
        'The parent node does not exist in this project.',
      );
    }
    return parent;
  }

  /** The path is the parent's path plus the code, so a free path is a code unique among live siblings. */
  private async assertPathFree(
    tx: TenantTransaction,
    projectId: string,
    path: string,
  ): Promise<void> {
    if ((await this.store.findByPath(tx, projectId, path)) !== null) {
      throw new ProjectStructureError(
        STRUCTURE_ERROR_REASONS.duplicateCode,
        `A sibling with the code at ${path} already exists.`,
      );
    }
  }

  private parse<T>(schema: ZodType<T>, value: unknown): T {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw new ProjectStructureError(
        STRUCTURE_ERROR_REASONS.invalidInput,
        parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '),
        { cause: parsed.error },
      );
    }
    return parsed.data;
  }
}
