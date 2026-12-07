import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  subtreePredicate,
  TreeRepository,
} from '../src/modules/project-structure/tree.repository.js';
import { TreeService } from '../src/modules/project-structure/tree.service.js';
import type { ActorContext } from '../src/modules/project-structure/project-structure.types.js';
import type { Database } from '../src/platform/database/database.js';
import { projects } from '../src/platform/database/schema/index.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROJECT_BIG = 'a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3';
const PROJECT_OTHER = 'a4a4a4a4-a4a4-4a4a-8a4a-a4a4a4a4a4a4';
const ACTOR = '99999999-9999-4999-8999-999999999999';
const ctxA: ActorContext = { tenantId: TENANT_A, actorUserId: ACTOR };

const BIG_ZONES = 40;
const BIG_BUILDINGS_PER_ZONE = 25;
const BIG_FLOORS_PER_BUILDING = 20;
const BIG_NODE_COUNT =
  1 +
  BIG_ZONES +
  BIG_ZONES * BIG_BUILDINGS_PER_ZONE +
  BIG_ZONES * BIG_BUILDINGS_PER_ZONE * BIG_FLOORS_PER_BUILDING;
const BIG_ZONE_SUBTREE =
  1 + BIG_BUILDINGS_PER_ZONE + BIG_BUILDINGS_PER_ZONE * BIG_FLOORS_PER_BUILDING;

let postgres: MigratedPostgres;
let database: Database;
let locations: TreeService;

const quietLogger = { info: () => undefined };

async function adminExec(statement: string, params: unknown[] = []): Promise<void> {
  await postgres.adminPool.query(statement, params);
}

afterAll(async () => {
  await postgres.stop();
});

describe('subtree queries use the path index', () => {
  beforeAll(async () => {
    postgres = await startMigratedPostgres();
    await adminExec(`insert into tenants (id, name) values ($1, 'Tenant A')`, [TENANT_A]);
    await adminExec(
      `insert into projects (id, tenant_id, name) values ($1, $3, 'A / Big'), ($2, $3, 'A / Other')`,
      [PROJECT_BIG, PROJECT_OTHER, TENANT_A],
    );
    await adminExec(`insert into users (id, tenant_id, display_name) values ($1, $2, 'Actor')`, [
      ACTOR,
      TENANT_A,
    ]);
    database = postgres.createAppDatabase(1);
    locations = new TreeService('location', database, new TreeRepository('location'), quietLogger);
    // Plot P > 40 zones Z1..Z40 > 25 buildings B1..B25 > 20 floors L1..L20 (about 20k rows).
    await adminExec(
      `insert into location_nodes (tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
       values ($1, $2, 'plot', 'P', 'P', '/P', 0, $3, $3)`,
      [TENANT_A, PROJECT_BIG, ACTOR],
    );
    await adminExec(
      `insert into location_nodes (tenant_id, project_id, parent_id, node_type, code, name_en, path, depth, created_by, updated_by)
       select $1, $2, p.id, 'zone', 'Z' || g, 'Z' || g, '/P/Z' || g, 1, $3, $3
       from location_nodes p, generate_series(1, ${String(BIG_ZONES)}) g where p.project_id = $2 and p.path = '/P'`,
      [TENANT_A, PROJECT_BIG, ACTOR],
    );
    await adminExec(
      `insert into location_nodes (tenant_id, project_id, parent_id, node_type, code, name_en, path, depth, created_by, updated_by)
       select $1, $2, z.id, 'building', 'B' || g, 'B' || g, z.path || '/B' || g, 2, $3, $3
       from location_nodes z, generate_series(1, ${String(BIG_BUILDINGS_PER_ZONE)}) g where z.project_id = $2 and z.depth = 1`,
      [TENANT_A, PROJECT_BIG, ACTOR],
    );
    await adminExec(
      `insert into location_nodes (tenant_id, project_id, parent_id, node_type, code, name_en, path, depth, created_by, updated_by)
       select $1, $2, b.id, 'floor', 'L' || g, 'L' || g, b.path || '/L' || g, 3, $3, $3
       from location_nodes b, generate_series(1, ${String(BIG_FLOORS_PER_BUILDING)}) g where b.project_id = $2 and b.depth = 2`,
      [TENANT_A, PROJECT_BIG, ACTOR],
    );
    await adminExec('analyze location_nodes');
  });

  it('seeds the expected number of nodes', async () => {
    const { rows } = await postgres.adminPool.query<{ count: string }>(
      `select count(*) from location_nodes where project_id = $1`,
      [PROJECT_BIG],
    );

    expect(Number(rows[0]?.count)).toBe(BIG_NODE_COUNT);
  });

  it('EXPLAIN of the subtree predicate shows an index scan on (project_id, path text_pattern_ops), not a sequential scan', async () => {
    const plan = await database.withTenant(TENANT_A, async (tx) => {
      const result = await tx.execute<{ 'QUERY PLAN': string }>(
        sql`explain (analyze, buffers, costs off)
            select id from location_nodes
            where ${subtreePredicate(PROJECT_BIG, '/P/Z7')} and deleted_at is null`,
      );
      return result.rows.map((row) => row['QUERY PLAN']).join('\n');
    });
    process.stdout.write(`EXPLAIN subtree /P/Z7 of ${String(BIG_NODE_COUNT)} nodes:\n${plan}\n`);

    expect(plan).toContain('location_nodes_project_path_live_uq');
    expect(plan).toContain('~>=~');
    expect(plan).not.toContain('Seq Scan on location_nodes');
  });

  it('returns exactly the subtree, and not a sibling whose code merely shares the prefix', async () => {
    const zone7 = await locations.getSubtree(ctxA, PROJECT_BIG, '/P/Z7');
    const zone1 = await locations.getSubtree(ctxA, PROJECT_BIG, '/P/Z1');

    expect(zone7).toHaveLength(BIG_ZONE_SUBTREE);
    expect(zone1).toHaveLength(BIG_ZONE_SUBTREE);
    expect(zone1.some((node) => node.path.startsWith('/P/Z10'))).toBe(false);
  });

  it('a project and tenant filter never lets a subtree query leak into another project', async () => {
    expect(await locations.getSubtree(ctxA, PROJECT_OTHER, '/P/Z7')).toEqual([]);
    const rows = await database.withTenant(TENANT_A, (tx) =>
      tx.select({ id: projects.id }).from(projects).where(eq(projects.id, PROJECT_BIG)),
    );
    expect(rows).toHaveLength(1);
  });
});
