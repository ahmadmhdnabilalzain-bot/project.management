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
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { ProjectStructureError, STRUCTURE_ERROR_REASONS } from './project-structure.errors.js';
import { parseInput, translateIntegrityError } from './tree-service-errors.js';
import type { ActorContext, Desired, VersionPrecondition } from './project-structure.types.js';
import type { NewNodeWithId, NodeNames, NodeRecord, TreeStore } from './tree.repository.js';
import {
  ancestorPaths,
  assertNestingAllowed,
  assertNodeType,
  assertNoCycle,
  childPlacement,
  planRelocation,
  type NodeRef,
  type Relocation,
} from './tree-rules.js';

/** A node to create, with the id it will have. */
export type PlannedNode = CreateNodeInput & { readonly id: string };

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
    const node = await this.database.withTenant(ctx.tenantId, (tx) =>
      this.createNodeIn(tx, ctx, projectId, input),
    );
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

  /**
   * `createNode` inside a transaction the caller already holds (it must be a
   * tenant transaction from `Database.withTenant`). This is how a route runs the
   * create in the same transaction as its idempotency key, so the node and the
   * key commit or roll back together. No logging here: the caller logs once the
   * transaction has committed.
   */
  async createNodeIn(
    tx: TenantTransaction,
    ctx: ActorContext,
    projectId: string,
    input: CreateNodeInput,
  ): Promise<StructureNode> {
    const data = this.parseNew(input);

    return this.translatingIntegrityErrors(async () => {
      await this.lockProject(tx, projectId);
      const parent = await this.loadParent(tx, projectId, data.parentId);
      assertNestingAllowed(this.kind, parent, data.nodeType);
      if (parent === null && this.kind === 'wbs') {
        const roots = await this.store.findRoots(tx, projectId);
        if (roots.length > 0) throw rootExists();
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
  }

  /**
   * `createNodeIn` for many nodes: the same rules, checked against one read of the tree, and
   * one write. Each node names its own id, so that a later one can stand under it. All or none.
   */
  async createManyIn(
    tx: TenantTransaction,
    ctx: ActorContext,
    projectId: string,
    nodes: readonly PlannedNode[],
  ): Promise<readonly NewNodeWithId[]> {
    if (nodes.length === 0) return [];
    return this.translatingIntegrityErrors(async () => {
      await this.lockProject(tx, projectId);
      const tree = await this.store.findByProject(tx, projectId);
      const byId = new Map<string, NodeRef>(tree.map((node) => [node.id, node]));
      const paths = new Set(tree.map((node) => node.path));
      let hasRoot = tree.some((node) => node.parentId === null);
      const made = nodes.map((node) => {
        const data = this.parseNew(node);
        const parent = data.parentId === null ? null : byId.get(data.parentId);
        if (parent === undefined) throw missingParent();
        assertNestingAllowed(this.kind, parent, data.nodeType);
        if (parent === null && this.kind === 'wbs') {
          if (hasRoot) throw rootExists();
          hasRoot = true;
        }
        const placement = childPlacement(parent, data.code);
        if (paths.has(placement.path)) throw duplicateCode(placement.path);
        paths.add(placement.path);
        byId.set(node.id, { id: node.id, nodeType: data.nodeType, ...placement });
        return {
          ...data,
          ...placement,
          id: node.id,
          tenantId: ctx.tenantId,
          projectId,
          costCodeId: this.kind === 'wbs' ? data.costCodeId : null,
          actorUserId: ctx.actorUserId,
        };
      });
      await this.store.insertMany(tx, made);
      return made;
    });
  }

  /**
   * New names for many nodes of one project, each at the version read. A stale one refuses all
   * (409). Codes and places do not change, so no path does.
   */
  async renameManyIn(
    tx: TenantTransaction,
    ctx: ActorContext,
    projectId: string,
    renames: readonly NodeNames[],
  ): Promise<void> {
    if (renames.length === 0) return;
    for (const { nameEn, nameAr } of renames) {
      this.parse(renameNodeInputSchema, { nameEn, nameAr });
    }
    await this.lockProject(tx, projectId);
    const nodes = await this.store.findByProject(tx, projectId);
    const versions = new Map(nodes.map((node) => [node.id, node.rowVersion]));
    for (const { id, expectedRowVersion } of renames) {
      const current = versions.get(id);
      if (current === undefined) {
        throw new ProjectStructureError(STRUCTURE_ERROR_REASONS.nodeNotFound, 'Node not found.');
      }
      assertRowVersionMatches(expectedRowVersion, current);
    }
    const changed = await this.store.renameMany(tx, renames, ctx.actorUserId);
    if (changed !== renames.length) {
      // The versions matched under the lock, so only a writer outside the service can get here.
      throw new Error(`Renamed ${String(changed)} of ${String(renames.length)} nodes.`);
    }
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

  /**
   * Changes names and/or the code. A code change rewrites the path of the node
   * and its subtree. A versioned write (conventions section 5): the caller names
   * the `rowVersion` it read, and a stale one is `STALE_VERSION` (409).
   */
  async renameNode(
    ctx: ActorContext,
    nodeId: string,
    input: RenameNodeInput,
    precondition: VersionPrecondition,
  ): Promise<StructureNode> {
    const result = await this.database.withTenant(ctx.tenantId, (tx) =>
      this.renameNodeIn(tx, ctx, nodeId, input, precondition),
    );
    this.logger.info(
      {
        kind: this.kind,
        nodeId,
        projectId: result.updated.projectId,
        fromPath: result.from,
        toPath: result.updated.path,
        actorUserId: ctx.actorUserId,
      },
      'Structure node renamed',
    );
    return result.updated;
  }

  /** `renameNode` inside a transaction the caller already holds (see `createNodeIn`). */
  async renameNodeIn(
    tx: TenantTransaction,
    ctx: ActorContext,
    nodeId: string,
    input: RenameNodeInput,
    precondition: VersionPrecondition,
  ): Promise<{ updated: StructureNode; from: string }> {
    const data = this.parse(renameNodeInputSchema, input);
    return this.relocateIn(
      tx,
      ctx,
      nodeId,
      (node) => ({
        newParentId: node.parentId,
        code: data.code ?? node.code,
        nameEn: data.nameEn ?? node.nameEn,
        nameAr: data.nameAr === undefined ? node.nameAr : data.nameAr,
        sortOrder: node.sortOrder,
      }),
      precondition,
    );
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

  /** Move: not versioned yet (a later change adds `If-Match`); the `row_version` still advances. */
  private async relocate(
    ctx: ActorContext,
    nodeId: string,
    verb: 'moved',
    desired: Desired,
  ): Promise<StructureNode> {
    const result = await this.database.withTenant(ctx.tenantId, (tx) =>
      this.relocateIn(tx, ctx, nodeId, desired),
    );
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

  /**
   * Shared by move and rename: both change where (or under which code) a node
   * sits. With a `precondition` the node must belong to `precondition.projectId`
   * (else it reads as not found, conventions section 1.2) and carry the
   * `rowVersion` the client read (else `STALE_VERSION`). The check runs after
   * the per-project lock, so it sees the state no other structure write can
   * change, and the write repeats it in SQL (`row_version = expected`).
   */
  private async relocateIn(
    tx: TenantTransaction,
    ctx: ActorContext,
    nodeId: string,
    desired: Desired,
    precondition?: VersionPrecondition,
  ): Promise<{ updated: StructureNode; from: string }> {
    return this.translatingIntegrityErrors(async () => {
      const found = await this.requireNode(tx, nodeId);
      await this.lockProject(tx, found.projectId);
      const node = await this.requireNode(tx, nodeId);
      if (precondition !== undefined) {
        if (node.projectId !== precondition.projectId) {
          throw new ProjectStructureError(STRUCTURE_ERROR_REASONS.nodeNotFound, 'Node not found.');
        }
        assertRowVersionMatches(precondition.expectedRowVersion, node.rowVersion);
      }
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
        ...(precondition === undefined
          ? {}
          : { expectedRowVersion: precondition.expectedRowVersion }),
        parentId: wanted.newParentId,
        code: wanted.code,
        nameEn: wanted.nameEn,
        nameAr: wanted.nameAr,
        sortOrder: wanted.sortOrder,
        path: relocation.toPath,
        depth: node.depth + relocation.depthDelta,
        actorUserId: ctx.actorUserId,
      });
      if (updated === null) {
        // The locked read said the version matched, so only a writer outside the service can get here.
        throw new ProjectStructureError(STRUCTURE_ERROR_REASONS.nodeNotFound, 'Node not found.');
      }
      return { updated, from: node.path };
    });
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
   * Turns the database's own integrity errors, which the service's checks
   * normally catch first, into the same domain errors: a same-path sibling or a
   * second WBS root that slipped past the checks (409), and a project that
   * vanished or was never the tenant's (404). Matched by constraint name, so
   * unrelated failures propagate. Runs inside the transaction, so it works the
   * same when a route composes this service into its own transaction.
   */
  private async translatingIntegrityErrors<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      throw translateIntegrityError(this.kind, error) ?? error;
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
    if (parent?.projectId !== projectId) throw missingParent();
    return parent;
  }

  /** The path is the parent's path plus the code, so a free path is a code unique among live siblings. */
  private async assertPathFree(
    tx: TenantTransaction,
    projectId: string,
    path: string,
  ): Promise<void> {
    if ((await this.store.findByPath(tx, projectId, path)) !== null) throw duplicateCode(path);
  }

  private parseNew(input: CreateNodeInput) {
    const data = this.parse(createNodeInputSchema, input);
    if (this.kind === 'location' && data.costCodeId !== null) {
      throw new ProjectStructureError(
        STRUCTURE_ERROR_REASONS.invalidInput,
        'Only WBS nodes carry a cost code.',
      );
    }
    assertNodeType(this.kind, data.nodeType);
    return data;
  }

  private parse<T>(schema: ZodType<T>, value: unknown): T {
    return parseInput(schema, value);
  }
}

const missingParent = () =>
  new ProjectStructureError(
    STRUCTURE_ERROR_REASONS.referenceInvalid,
    'The parent node does not exist in this project.',
  );

const rootExists = () =>
  new ProjectStructureError(
    STRUCTURE_ERROR_REASONS.rootExists,
    'The project already has a WBS root.',
  );

const duplicateCode = (path: string) =>
  new ProjectStructureError(
    STRUCTURE_ERROR_REASONS.duplicateCode,
    `A sibling with the code at ${path} already exists.`,
  );
