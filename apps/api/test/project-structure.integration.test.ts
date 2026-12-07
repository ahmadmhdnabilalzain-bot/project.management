import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TreeRepository } from '../src/modules/project-structure/tree.repository.js';
import { TreeService } from '../src/modules/project-structure/tree.service.js';
import type { StructureNode } from '@pm/contracts';
import { createBarrier } from './support/races.js';
import {
  createNode as create,
  ctxA,
  PROJECT_A1,
  PROJECT_A2,
  provisionProjectStructureFixture,
  versionOf,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';

const POOL_CONCURRENT = 4;
const quietLogger = { info: () => undefined };
const RACING_REQUESTS = 2;
const BARRIER_TIMEOUT_MS = 800;
const MAX_LEVELS = 32;
const CHAIN_ZONES = 29;

/**
 * Holds every move at the point where its cycle and depth checks are done and
 * its write is next, until both racers are there. Without the per-project lock
 * both pass their checks on the same state; with it the second request is
 * still blocked on the lock, the barrier times out, and it re-reads afterwards.
 */
class GatedTreeRepository extends TreeRepository {
  constructor(private readonly gate: () => Promise<void>) {
    super('location');
  }

  override async deepestDepthInSubtree(
    ...args: Parameters<TreeRepository['deepestDepthInSubtree']>
  ): Promise<number> {
    const deepest = await super.deepestDepthInSubtree(...args);
    await this.gate();
    return deepest;
  }
}

let fixture: ProjectStructureFixture;
let postgres: ProjectStructureFixture['postgres'];
let locations: TreeService;
let wbs: TreeService;

const racingService = (): TreeService =>
  new TreeService(
    'location',
    postgres.createAppDatabase(POOL_CONCURRENT),
    new GatedTreeRepository(createBarrier(RACING_REQUESTS, BARRIER_TIMEOUT_MS)),
    quietLogger,
  );

beforeAll(async () => {
  fixture = await provisionProjectStructureFixture();
  ({ postgres, locations, wbs } = fixture);
});

afterAll(async () => {
  await postgres.stop();
});

describe('migration', () => {
  it('applies from empty: both tables exist with forced RLS, one policy each, and app-role grants', async () => {
    const tables = await postgres.adminPool.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      `select relname, relrowsecurity, relforcerowsecurity from pg_class
       where relname in ('wbs_nodes', 'location_nodes') and relkind = 'r' order by relname`,
    );
    const policies = await postgres.adminPool.query<{
      tablename: string;
      cmd: string;
      qual: string;
      with_check: string;
    }>(
      `select tablename, cmd, qual, with_check from pg_policies
       where tablename in ('wbs_nodes', 'location_nodes') order by tablename`,
    );
    const grants = await postgres.adminPool.query<{ table_name: string; privilege_type: string }>(
      `select table_name, privilege_type from information_schema.role_table_grants
       where grantee = 'pm_app' and table_name in ('wbs_nodes', 'location_nodes')
       order by table_name, privilege_type`,
    );

    expect(tables.rows).toEqual([
      { relname: 'location_nodes', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'wbs_nodes', relrowsecurity: true, relforcerowsecurity: true },
    ]);
    expect(policies.rows.map((row) => [row.tablename, row.cmd])).toEqual([
      ['location_nodes', 'ALL'],
      ['wbs_nodes', 'ALL'],
    ]);
    policies.rows.forEach((row) => {
      expect(row.qual).toContain("current_setting('app.tenant_id'");
      expect(row.with_check).toContain("current_setting('app.tenant_id'");
      expect(`${row.qual} ${row.with_check}`.toLowerCase()).not.toContain(' or ');
    });
    expect(grants.rows.map((row) => `${row.table_name}:${row.privilege_type}`)).toEqual([
      'location_nodes:DELETE',
      'location_nodes:INSERT',
      'location_nodes:SELECT',
      'location_nodes:UPDATE',
      'wbs_nodes:DELETE',
      'wbs_nodes:INSERT',
      'wbs_nodes:SELECT',
      'wbs_nodes:UPDATE',
    ]);
  });

  it('indexes the path column with text_pattern_ops so prefix queries are index scans', async () => {
    const { rows } = await postgres.adminPool.query<{ indexname: string; indexdef: string }>(
      `select indexname, indexdef from pg_indexes
       where indexname in ('location_nodes_project_path_live_uq', 'wbs_nodes_project_path_live_uq')`,
    );

    expect(rows).toHaveLength(2);
    rows.forEach((row) => {
      expect(row.indexdef).toContain('path text_pattern_ops');
    });
  });
});

describe('the service against real Postgres', () => {
  it('builds, moves, renames and archives a location tree', async () => {
    const plot = await create(locations, ctxA, PROJECT_A1, null, 'plot', 'P');
    const zone = await create(locations, ctxA, PROJECT_A1, plot.id, 'zone', 'Z1');
    const building = await create(locations, ctxA, PROJECT_A1, zone.id, 'building', 'B1');
    const floor = await create(locations, ctxA, PROJECT_A1, building.id, 'floor', 'L1');
    const unit = await create(locations, ctxA, PROJECT_A1, floor.id, 'unit', 'U1');
    const other = await create(locations, ctxA, PROJECT_A1, null, 'plot', 'Q');

    const moved = await locations.moveNode(ctxA, zone.id, { newParentId: other.id });
    await locations.renameNode(ctxA, zone.id, { code: 'ZA' }, versionOf(moved));

    const subtree = await locations.getSubtree(ctxA, PROJECT_A1, '/Q/ZA');
    expect(subtree.map((node) => [node.path, node.depth])).toEqual([
      ['/Q/ZA', 1],
      ['/Q/ZA/B1', 2],
      ['/Q/ZA/B1/L1', 3],
      ['/Q/ZA/B1/L1/U1', 4],
    ]);
    expect((await locations.getAncestors(ctxA, unit.id)).map((node) => node.path)).toEqual([
      '/Q',
      '/Q/ZA',
      '/Q/ZA/B1',
      '/Q/ZA/B1/L1',
    ]);
    expect((await locations.listChildren(ctxA, building.id)).map((node) => node.path)).toEqual([
      '/Q/ZA/B1/L1',
    ]);
    expect(await locations.getSubtree(ctxA, PROJECT_A1, '/P')).toHaveLength(1);

    await expect(locations.archiveNode(ctxA, building.id)).rejects.toMatchObject({
      reason: 'HAS_CHILDREN',
    });
    await locations.archiveNode(ctxA, unit.id);
    expect(await locations.listChildren(ctxA, floor.id)).toEqual([]);
    await expect(
      create(locations, ctxA, PROJECT_A1, floor.id, 'unit', 'U1'),
    ).resolves.toMatchObject({
      path: '/Q/ZA/B1/L1/U1',
    });
  });

  it('builds a WBS with the cost code reference held without a foreign key', async () => {
    const root = await create(wbs, ctxA, PROJECT_A1, null, 'project', 'PRJ');
    const pkg = await create(wbs, ctxA, PROJECT_A1, root.id, 'package', '3');
    const costCodeId = randomUUID();

    const activity = await wbs.createNode(ctxA, PROJECT_A1, {
      parentId: pkg.id,
      nodeType: 'activity',
      code: '3.1',
      nameEn: 'Blockwork',
      costCodeId,
    });

    expect(activity).toMatchObject({ path: '/PRJ/3/3.1', costCodeId });
    await expect(create(wbs, ctxA, PROJECT_A1, null, 'project', 'PRJ2')).rejects.toMatchObject({
      reason: 'ROOT_EXISTS',
    });
  });

  it('serialises concurrent moves that would otherwise create a cycle', async () => {
    const service = racingService();
    const plot = await create(service, ctxA, PROJECT_A2, null, 'plot', 'P');
    const left = await create(service, ctxA, PROJECT_A2, plot.id, 'zone', 'L');
    const right = await create(service, ctxA, PROJECT_A2, plot.id, 'zone', 'R');

    // Both moves have read the tree (cycle and depth checks done) before either writes.
    const outcomes = await Promise.allSettled([
      service.moveNode(ctxA, left.id, { newParentId: right.id }),
      service.moveNode(ctxA, right.id, { newParentId: left.id }),
    ]);

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['fulfilled', 'rejected']);
    const rejected = outcomes.find((outcome) => outcome.status === 'rejected');
    expect(rejected).toMatchObject({ reason: { reason: 'CYCLE' } });
    const paths = (await service.getSubtree(ctxA, PROJECT_A2, '/P')).map((node) => node.path);
    expect(paths).toHaveLength(3);
    expect(new Set(paths).size).toBe(3);
  });

  it('serialises concurrent moves that would together exceed the depth limit', async () => {
    const service = racingService();
    const plot = await create(service, ctxA, PROJECT_A2, null, 'plot', 'DP');
    // Chain DP > 29 zones: the tip sits at depth 29, so a two-level subtree under it ends at depth 31, the last allowed.
    const tip = await Array.from({ length: CHAIN_ZONES }).reduce<Promise<StructureNode>>(
      async (parent, _unused, index) =>
        create(service, ctxA, PROJECT_A2, (await parent).id, 'zone', `C${index}`),
      Promise.resolve(plot),
    );
    const subtree = await create(service, ctxA, PROJECT_A2, plot.id, 'zone', 'S');
    const deepest = await create(service, ctxA, PROJECT_A2, subtree.id, 'zone', 'S1');
    const extra = await create(service, ctxA, PROJECT_A2, plot.id, 'zone', 'X');

    // Alone, each move is legal. Together they would put X at level 33.
    const outcomes = await Promise.allSettled([
      service.moveNode(ctxA, subtree.id, { newParentId: tip.id }),
      service.moveNode(ctxA, extra.id, { newParentId: deepest.id }),
    ]);

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['fulfilled', 'rejected']);
    const rejected = outcomes.find((outcome) => outcome.status === 'rejected');
    expect(rejected).toMatchObject({ reason: { reason: 'DEPTH_EXCEEDED' } });
    const { rows } = await postgres.adminPool.query<{ worst: number; bad: string }>(
      `select max(depth) as worst,
              count(*) filter (
                where depth <> array_length(string_to_array(path, '/'), 1) - 2
              )::text as bad
         from location_nodes where project_id = $1 and deleted_at is null`,
      [PROJECT_A2],
    );
    expect(rows[0]?.worst).toBeLessThan(MAX_LEVELS);
    expect(rows[0]?.bad).toBe('0');
  });
});
