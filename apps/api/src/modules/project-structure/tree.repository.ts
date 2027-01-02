import type { StructureNode, TreeKind } from '@pm/contracts';
import { inSets } from './in-sets.js';
import { eq, sql, type SQL } from 'drizzle-orm';
import { projects } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { descendantPrefix } from './tree-rules.js';

/** A live node as read from storage: the wire shape. */
export type NodeRecord = StructureNode;

export interface NewNode {
  readonly tenantId: string;
  readonly projectId: string;
  readonly parentId: string | null;
  readonly nodeType: string;
  readonly code: string;
  readonly nameEn: string;
  readonly nameAr: string | null;
  readonly sortOrder: number;
  readonly path: string;
  readonly depth: number;
  readonly costCodeId: string | null;
  readonly actorUserId: string;
}

export type NewNodeWithId = NewNode & { readonly id: string };

export interface NodeNames {
  readonly id: string;
  readonly nameEn: string;
  readonly nameAr: string | null;
  readonly expectedRowVersion: number;
}

export interface NodeUpdate {
  readonly id: string;
  /** When set the write also requires this `row_version`, so a stale writer changes nothing (defence in depth behind the service's check). */
  readonly expectedRowVersion?: number;
  readonly parentId: string | null;
  readonly code: string;
  readonly nameEn: string;
  readonly nameAr: string | null;
  readonly sortOrder: number;
  readonly path: string;
  readonly depth: number;
  readonly actorUserId: string;
}

export interface SubtreeShift {
  readonly projectId: string;
  readonly fromPath: string;
  readonly toPath: string;
  readonly depthDelta: number;
  readonly actorUserId: string;
}

/** What `TreeService` needs from storage. Every method runs inside the caller's tenant transaction. */
export interface TreeStore {
  projectExists(tx: TenantTransaction, projectId: string): Promise<boolean>;
  /** Serialises structure writes of one project until the transaction ends. */
  lockProjectTree(tx: TenantTransaction, projectId: string): Promise<void>;
  findById(tx: TenantTransaction, id: string): Promise<NodeRecord | null>;
  findByPath(tx: TenantTransaction, projectId: string, path: string): Promise<NodeRecord | null>;
  findRoots(tx: TenantTransaction, projectId: string): Promise<NodeRecord[]>;
  findChildren(tx: TenantTransaction, parentId: string): Promise<NodeRecord[]>;
  findSubtree(tx: TenantTransaction, projectId: string, path: string): Promise<NodeRecord[]>;
  findByPaths(tx: TenantTransaction, projectId: string, paths: string[]): Promise<NodeRecord[]>;
  countChildren(tx: TenantTransaction, parentId: string): Promise<number>;
  deepestDepthInSubtree(tx: TenantTransaction, node: NodeRecord): Promise<number>;
  insert(tx: TenantTransaction, node: NewNode): Promise<NodeRecord>;
  findByProject(tx: TenantTransaction, projectId: string): Promise<NodeRecord[]>;
  /** Many nodes in one statement, ids given; a parent stands before its children. */
  insertMany(tx: TenantTransaction, nodes: readonly NewNodeWithId[]): Promise<void>;
  /** Names only, each at the version read. Says how many rows it changed. */
  renameMany(
    tx: TenantTransaction,
    renames: readonly NodeNames[],
    actorUserId: string,
  ): Promise<number>;
  /** Rewrites path and depth of every live node strictly below `fromPath`. */
  shiftDescendants(tx: TenantTransaction, shift: SubtreeShift): Promise<number>;
  /** `null` when `expectedRowVersion` was given and the stored row has moved on (or is gone). */
  update(tx: TenantTransaction, update: NodeUpdate): Promise<NodeRecord | null>;
  archive(tx: TenantTransaction, id: string, actorUserId: string): Promise<void>;
}

interface NodeRow extends Record<string, unknown> {
  id: string;
  project_id: string;
  parent_id: string | null;
  node_type: string;
  code: string;
  name_en: string;
  name_ar: string | null;
  sort_order: number;
  path: string;
  depth: number;
  cost_code_id: string | null;
  created_at: string;
  updated_at: string;
  row_version: number;
}

/**
 * The Drizzle driver hands raw statements timestamps as driver-formatted
 * strings, so the database formats them: UTC ISO 8601 with milliseconds.
 */
function isoUtc(column: 'created_at' | 'updated_at'): string {
  return `to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as ${column}`;
}

/**
 * `path = p or starts_with(path, 'p/')`, served by the (project_id, path
 * text_pattern_ops) index: an equality probe plus a prefix range scan. Not
 * `LIKE`: it is not leakproof, so under RLS it cannot be an index condition
 * (measured: sequential scan of every row of the table). Exported so the
 * integration test can `EXPLAIN` the exact predicate the service runs.
 */
export function subtreePredicate(projectId: string, path: string): SQL {
  return sql`project_id = ${projectId} and (path = ${path} or starts_with(path, ${descendantPrefix(path)}))`;
}

/**
 * Raw SQL on purpose: both trees share every column but `cost_code_id`, and
 * the queries are the same text over a different table. Table names come from
 * the closed `TABLE_BY_KIND` map, never from input; values are always bound.
 * Every read is `deleted_at is null` (live nodes only) and relies on RLS for
 * the tenant boundary.
 */
const TABLE_BY_KIND = { wbs: 'wbs_nodes', location: 'location_nodes' } as const;

export class TreeRepository implements TreeStore {
  private readonly table: ReturnType<typeof sql.identifier>;
  private readonly columns: SQL;

  constructor(private readonly kind: TreeKind) {
    this.table = sql.identifier(TABLE_BY_KIND[kind]);
    this.columns = sql.raw(
      [
        'id',
        'project_id',
        'parent_id',
        'node_type',
        'code',
        'name_en',
        'name_ar',
        'sort_order',
        'path',
        'depth',
        kind === 'wbs' ? 'cost_code_id' : 'null::uuid as cost_code_id',
        isoUtc('created_at'),
        isoUtc('updated_at'),
        'row_version',
      ].join(', '),
    );
  }

  async projectExists(tx: TenantTransaction, projectId: string): Promise<boolean> {
    // `projects` is under RLS: another tenant's project is invisible, hence "not found".
    const rows = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId));
    return rows.length > 0;
  }

  async lockProjectTree(tx: TenantTransaction, projectId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`${this.kind}:${projectId}`}, 0))`,
    );
  }

  async findById(tx: TenantTransaction, id: string): Promise<NodeRecord | null> {
    return (await this.select(tx, sql`id = ${id}`))[0] ?? null;
  }

  async findByPath(
    tx: TenantTransaction,
    projectId: string,
    path: string,
  ): Promise<NodeRecord | null> {
    return (await this.select(tx, sql`project_id = ${projectId} and path = ${path}`))[0] ?? null;
  }

  findRoots(tx: TenantTransaction, projectId: string): Promise<NodeRecord[]> {
    return this.select(
      tx,
      sql`project_id = ${projectId} and parent_id is null`,
      sql`sort_order, code`,
    );
  }

  findChildren(tx: TenantTransaction, parentId: string): Promise<NodeRecord[]> {
    return this.select(tx, sql`parent_id = ${parentId}`, sql`sort_order, code`);
  }

  /** The node at `path` and everything below it. */
  findSubtree(tx: TenantTransaction, projectId: string, path: string): Promise<NodeRecord[]> {
    return this.select(tx, subtreePredicate(projectId, path), sql`depth, sort_order, code`);
  }

  findByPaths(tx: TenantTransaction, projectId: string, paths: string[]): Promise<NodeRecord[]> {
    if (paths.length === 0) {
      return Promise.resolve([]);
    }
    return this.select(
      tx,
      sql`project_id = ${projectId} and path in (${sql.join(
        paths.map((path) => sql`${path}`),
        sql`, `,
      )})`,
      sql`depth`,
    );
  }

  async countChildren(tx: TenantTransaction, parentId: string): Promise<number> {
    const result = await tx.execute<{ count: string }>(
      sql`select count(*)::text as count from ${this.table} where parent_id = ${parentId} and deleted_at is null`,
    );
    return Number(result.rows[0]?.count ?? 0);
  }

  async deepestDepthInSubtree(tx: TenantTransaction, node: NodeRecord): Promise<number> {
    const result = await tx.execute<{ deepest: number | null }>(
      sql`select max(depth) as deepest from ${this.table}
          where ${subtreePredicate(node.projectId, node.path)} and deleted_at is null`,
    );
    return result.rows[0]?.deepest ?? node.depth;
  }

  async insert(tx: TenantTransaction, node: NewNode): Promise<NodeRecord> {
    const costCode =
      this.kind === 'wbs'
        ? { columns: sql`, cost_code_id`, values: sql`, ${node.costCodeId}` }
        : { columns: sql``, values: sql`` };
    const result = await tx.execute<NodeRow>(
      sql`insert into ${this.table}
            (tenant_id, project_id, parent_id, node_type, code, name_en, name_ar, sort_order,
             path, depth, created_by, updated_by${costCode.columns})
          values (${node.tenantId}, ${node.projectId}, ${node.parentId}, ${node.nodeType}, ${node.code},
                  ${node.nameEn}, ${node.nameAr}, ${node.sortOrder}, ${node.path}, ${node.depth},
                  ${node.actorUserId}, ${node.actorUserId}${costCode.values})
          returning ${this.columns}`,
    );
    return this.mapOne(result.rows);
  }

  findByProject(tx: TenantTransaction, projectId: string): Promise<NodeRecord[]> {
    return this.select(tx, sql`project_id = ${projectId}`);
  }

  async insertMany(tx: TenantTransaction, nodes: readonly NewNodeWithId[]): Promise<void> {
    for (const set of inSets(nodes)) await this.insertSet(tx, set);
  }

  private async insertSet(tx: TenantTransaction, nodes: readonly NewNodeWithId[]): Promise<void> {
    const costCode =
      this.kind === 'wbs'
        ? { columns: sql`, cost_code_id`, values: sql`, v."costCodeId"` }
        : { columns: sql``, values: sql`` };
    await tx.execute(
      sql`insert into ${this.table}
            (id, tenant_id, project_id, parent_id, node_type, code, name_en, name_ar, sort_order,
             path, depth, created_by, updated_by${costCode.columns})
          select v.id, v."tenantId", v."projectId", v."parentId", v."nodeType", v.code, v."nameEn",
                 v."nameAr", v."sortOrder", v.path, v.depth, v."actorUserId",
                 v."actorUserId"${costCode.values}
          from jsonb_to_recordset(${JSON.stringify(nodes)}::jsonb) as v(
            id uuid, "tenantId" uuid, "projectId" uuid, "parentId" uuid, "nodeType" text,
            code text, "nameEn" text, "nameAr" text, "sortOrder" int, path text, depth int,
            "costCodeId" uuid, "actorUserId" uuid)`,
    );
  }

  async renameMany(
    tx: TenantTransaction,
    renames: readonly NodeNames[],
    actorUserId: string,
  ): Promise<number> {
    const result = await tx.execute(
      sql`update ${this.table} as t
          set name_en = v."nameEn", name_ar = v."nameAr", updated_at = now(),
              updated_by = ${actorUserId}
          from jsonb_to_recordset(${JSON.stringify(renames)}::jsonb) as v(
            id uuid, "nameEn" text, "nameAr" text, "expectedRowVersion" int)
          where t.id = v.id and t.deleted_at is null and t.row_version = v."expectedRowVersion"`,
    );
    return result.rowCount ?? 0;
  }

  async shiftDescendants(tx: TenantTransaction, shift: SubtreeShift): Promise<number> {
    const result = await tx.execute(
      sql`update ${this.table}
          set path = ${shift.toPath} || substr(path, ${shift.fromPath.length + 1}),
              depth = depth + ${shift.depthDelta},
              updated_at = now(),
              updated_by = ${shift.actorUserId}
          where project_id = ${shift.projectId} and deleted_at is null
            and starts_with(path, ${descendantPrefix(shift.fromPath)})`,
    );
    return result.rowCount ?? 0;
  }

  async update(tx: TenantTransaction, update: NodeUpdate): Promise<NodeRecord | null> {
    // `row_version` is bumped by the `bump_row_version` trigger, never here.
    const versionGuard =
      update.expectedRowVersion === undefined
        ? sql``
        : sql`and row_version = ${update.expectedRowVersion}`;
    const result = await tx.execute<NodeRow>(
      sql`update ${this.table}
          set parent_id = ${update.parentId}, code = ${update.code}, name_en = ${update.nameEn},
              name_ar = ${update.nameAr}, sort_order = ${update.sortOrder}, path = ${update.path},
              depth = ${update.depth}, updated_at = now(), updated_by = ${update.actorUserId}
          where id = ${update.id} and deleted_at is null ${versionGuard}
          returning ${this.columns}`,
    );
    const row = result.rows[0];
    if (row === undefined && update.expectedRowVersion === undefined) {
      throw new Error(`Expected a ${this.kind} node row from the statement, got none.`);
    }
    return row === undefined ? null : this.map(row);
  }

  async archive(tx: TenantTransaction, id: string, actorUserId: string): Promise<void> {
    await tx.execute(
      sql`update ${this.table}
          set deleted_at = now(), updated_at = now(), updated_by = ${actorUserId}
          where id = ${id} and deleted_at is null`,
    );
  }

  private async select(tx: TenantTransaction, where: SQL, orderBy?: SQL): Promise<NodeRecord[]> {
    const result = await tx.execute<NodeRow>(
      sql`select ${this.columns} from ${this.table}
          where ${where} and deleted_at is null
          ${orderBy === undefined ? sql`` : sql`order by ${orderBy}`}`,
    );
    return result.rows.map((row) => this.map(row));
  }

  private mapOne(rows: NodeRow[]): NodeRecord {
    const row = rows[0];
    if (row === undefined) {
      throw new Error(`Expected a ${this.kind} node row from the statement, got none.`);
    }
    return this.map(row);
  }

  private map(row: NodeRow): NodeRecord {
    return {
      id: row.id,
      projectId: row.project_id,
      parentId: row.parent_id,
      kind: this.kind,
      nodeType: row.node_type,
      code: row.code,
      nameEn: row.name_en,
      nameAr: row.name_ar,
      sortOrder: row.sort_order,
      path: row.path,
      depth: row.depth,
      costCodeId: row.cost_code_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      rowVersion: row.row_version,
    };
  }
}
