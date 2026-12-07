import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import type { StructureNode } from '@pm/contracts';
import { mapExceptionToProblem } from '../src/platform/http/map-exception.js';
import {
  ACTOR,
  ACTOR_B,
  createNode as create,
  ctxA,
  failureMessage,
  PROJECT_A1,
  PROJECT_A2,
  PROJECT_B1,
  provisionProjectStructureFixture,
  TENANT_A,
  TENANT_B,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';

let fixture: ProjectStructureFixture;
let database: ProjectStructureFixture['database'];
let locations: ProjectStructureFixture['locations'];
let wbs: ProjectStructureFixture['wbs'];

const PROBLEM_CONTEXT = { requestId: 'req-1', instance: '/projects/x/location-nodes' };
const HTTP_NOT_FOUND = 404;
const HTTP_UNPROCESSABLE = 422;
const HTTP_CONFLICT = 409;
const MAX_LEVELS = 32;
/** Leaves room for a three-level subtree to overflow the limit when moved under the chain. */
const NEAR_LIMIT_MARGIN = 3;

beforeAll(async () => {
  fixture = await provisionProjectStructureFixture();
  ({ database, locations, wbs } = fixture);
});

afterAll(async () => {
  await fixture.postgres.stop();
});

async function failureOf(attempt: Promise<unknown>): Promise<unknown> {
  try {
    await attempt;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to fail');
}

/** The depth a path implies: `/A` is 0, `/A/B` is 1. */
const depthOfPath = (path: string): number => path.split('/').slice(1).length - 1;

/** Every row's stored depth must equal the depth its path implies. */
const depthsAgreeWithPaths = (layout: Record<string, number>): boolean =>
  Object.entries(layout).every(([path, depth]) => depth === depthOfPath(path));

/** `path -> depth` of the live nodes of a project's location tree whose first path segment is one of `roots`. */
async function layoutOf(
  projectId: string,
  roots: readonly string[],
): Promise<Record<string, number>> {
  const { rows } = await fixture.postgres.adminPool.query<{ path: string; depth: number }>(
    `select path, depth from location_nodes
      where project_id = $1 and deleted_at is null and split_part(path, '/', 2) = any($2::text[])
      order by path`,
    [projectId, roots],
  );
  return Object.fromEntries(rows.map((row) => [row.path, row.depth]));
}

describe('a node cannot name another tenant project (composite project foreign key)', () => {
  it('has no plain project_id foreign key: only the (tenant_id, project_id) pair references projects', async () => {
    const { rows } = await fixture.postgres.adminPool.query<{ conname: string; columns: string }>(
      `select c.conname,
              (select string_agg(a.attname, ',' order by k.ord)
                 from unnest(c.conkey) with ordinality as k(attnum, ord)
                 join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) as columns
         from pg_constraint c
        where c.contype = 'f' and c.confrelid = 'projects'::regclass
          and c.conrelid in ('wbs_nodes'::regclass, 'location_nodes'::regclass)
        order by c.conname`,
    );

    expect(rows).toEqual([
      { conname: 'location_nodes_project_fk', columns: 'tenant_id,project_id' },
      { conname: 'wbs_nodes_project_fk', columns: 'tenant_id,project_id' },
    ]);
  });

  it('projects carries the (tenant_id, id) unique key the composite foreign keys need', async () => {
    const { rows } = await fixture.postgres.adminPool.query<{ conname: string }>(
      `select conname from pg_constraint where conrelid = 'projects'::regclass and contype = 'u'`,
    );

    expect(rows.map((row) => row.conname)).toContain('projects_tenant_id_id_unique');
  });

  it.each([
    { table: 'location_nodes', type: 'plot' },
    { table: 'wbs_nodes', type: 'project' },
  ])(
    'the database refuses a $table row of tenant A that names tenant B project, even from a tenant A transaction',
    async ({ table, type }) => {
      // Foreign key checks run without row-level security, so only the composite key can catch this.
      const attempt = database.withTenant(TENANT_A, (tx) =>
        tx.execute(
          sql`insert into ${sql.identifier(table)}
                (tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
              values (${TENANT_A}, ${PROJECT_B1}, ${type}, 'SMUGGLE', 'S', '/SMUGGLE', 0, ${ACTOR}, ${ACTOR})`,
        ),
      );

      expect(await failureMessage(attempt)).toContain(`${table}_project_fk`);
    },
  );

  it('createNode with tenant B project id in the path is 404 NOT_FOUND', async () => {
    const error = await failureOf(create(locations, ctxA, PROJECT_B1, null, 'plot', 'NOPE'));

    expect(error).toMatchObject({ reason: 'PROJECT_NOT_FOUND', status: HTTP_NOT_FOUND });
    expect(mapExceptionToProblem(error, PROBLEM_CONTEXT).problem).toMatchObject({
      status: HTTP_NOT_FOUND,
      code: 'NOT_FOUND',
    });
    const { rows } = await fixture.postgres.adminPool.query(
      'select 1 from location_nodes where code = $1',
      ['NOPE'],
    );
    expect(rows).toHaveLength(0);
  });

  it('createNode with an unknown project id in the path is the same 404', async () => {
    const error = await failureOf(
      create(wbs, ctxA, 'ffffffff-ffff-4fff-8fff-ffffffffffff', null, 'project', 'NOPE'),
    );

    expect(error).toMatchObject({ reason: 'PROJECT_NOT_FOUND', status: HTTP_NOT_FOUND });
  });

  it('createNode with a parent id in the body that is another project or tenant is 422 REFERENCE_INVALID', async () => {
    const foreignProject = await create(locations, ctxA, PROJECT_A2, null, 'plot', 'OTHERP');
    const [bRow] = (
      await fixture.postgres.adminPool.query<{ id: string }>(
        `insert into location_nodes (tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
         values ($1, $2, 'plot', 'BPLOT', 'B plot', '/BPLOT', 0, $3, $3) returning id`,
        [TENANT_B, PROJECT_B1, ACTOR_B],
      )
    ).rows;

    const inOtherProject = await failureOf(
      create(locations, ctxA, PROJECT_A1, foreignProject.id, 'zone', 'Z'),
    );
    const inOtherTenant = await failureOf(
      create(locations, ctxA, PROJECT_A1, bRow?.id ?? null, 'zone', 'Z'),
    );

    [inOtherProject, inOtherTenant].forEach((error) => {
      expect(error).toMatchObject({ reason: 'REFERENCE_INVALID', status: HTTP_UNPROCESSABLE });
      expect(mapExceptionToProblem(error, PROBLEM_CONTEXT).problem).toMatchObject({
        status: HTTP_UNPROCESSABLE,
        code: 'REFERENCE_INVALID',
      });
    });
  });

  it.each([
    ['location_nodes', 'created_by', 'location_nodes_created_by_fk'],
    ['location_nodes', 'updated_by', 'location_nodes_updated_by_fk'],
    ['wbs_nodes', 'created_by', 'wbs_nodes_created_by_fk'],
    ['wbs_nodes', 'updated_by', 'wbs_nodes_updated_by_fk'],
  ])('%s.%s must name a user of the same tenant (%s)', async (table, column, constraint) => {
    const nodeType = table === 'wbs_nodes' ? 'project' : 'plot';
    const stranger = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const other = column === 'created_by' ? 'updated_by' : 'created_by';

    const message = await failureMessage(
      fixture.postgres.adminPool.query(
        `insert into ${table} (tenant_id, project_id, node_type, code, name_en, path, depth, ${column}, ${other})
         values ($1, $2, $3, 'NOUSER', 'x', '/NOUSER', 0, $4, $5)`,
        [TENANT_A, PROJECT_A1, nodeType, stranger, ACTOR],
      ),
    );

    expect(message).toContain(constraint);
  });

  it('getSubtree for a project that does not exist, or is hidden, is 404, not an empty tree', async () => {
    const hidden = await failureOf(locations.getSubtree(ctxA, PROJECT_B1, '/BPLOT'));
    const unknown = await failureOf(
      locations.getSubtree(ctxA, 'ffffffff-ffff-4fff-8fff-ffffffffffff', '/X'),
    );

    [hidden, unknown].forEach((error) => {
      expect(error).toMatchObject({ reason: 'PROJECT_NOT_FOUND', status: HTTP_NOT_FOUND });
    });
    await expect(locations.getSubtree(ctxA, PROJECT_A1, '/NOTHING-HERE')).resolves.toEqual([]);
  });
});

describe('codes are upper-case, unique per parent, and at most 32 levels deep', () => {
  it('normalises a code to upper case and refuses its other-case twin among siblings (409)', async () => {
    const root = await create(locations, ctxA, PROJECT_A1, null, 'plot', 'cases');
    const first = await create(locations, ctxA, PROJECT_A1, root.id, 'zone', 'b1');

    expect(root.code).toBe('CASES');
    expect(first).toMatchObject({ code: 'B1', path: '/CASES/B1' });
    const twin = await failureOf(create(locations, ctxA, PROJECT_A1, root.id, 'zone', 'B1'));
    expect(twin).toMatchObject({ reason: 'DUPLICATE_SIBLING_CODE', status: HTTP_CONFLICT });
    await expect(create(locations, ctxA, PROJECT_A1, root.id, 'zone', 'b2')).resolves.toMatchObject(
      { path: '/CASES/B2' },
    );
  });

  it('the database itself refuses a lower-case code or path', async () => {
    const insert = (code: string, path: string) =>
      database.withTenant(TENANT_A, (tx) =>
        tx.execute(
          sql`insert into location_nodes
                (tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
              values (${TENANT_A}, ${PROJECT_A1}, 'plot', ${code}, 'x', ${path}, 0, ${ACTOR}, ${ACTOR})`,
        ),
      );

    expect(await failureMessage(insert('lower', '/LOWER'))).toContain('location_nodes_code_valid');
    expect(await failureMessage(insert('UPPER', '/lower/UPPER'))).toContain(
      'location_nodes_path_valid',
    );
  });

  it('accepts a tree 32 levels deep and refuses the 33rd level', async () => {
    const root = await create(locations, ctxA, PROJECT_A1, null, 'plot', 'DEEP');
    const chain = await Array.from({ length: MAX_LEVELS - 1 }).reduce<Promise<StructureNode>>(
      async (parent, _unused, index) =>
        create(locations, ctxA, PROJECT_A1, (await parent).id, 'zone', `L${String(index)}`),
      Promise.resolve(root),
    );

    expect(chain.depth).toBe(MAX_LEVELS - 1);
    const tooDeep = await failureOf(create(locations, ctxA, PROJECT_A1, chain.id, 'zone', 'MORE'));
    expect(tooDeep).toMatchObject({ reason: 'DEPTH_EXCEEDED', status: HTTP_UNPROCESSABLE });
  });
});

describe('relocating a subtree with a non-zero depth delta (real Postgres)', () => {
  it('moves down by two levels and back up to the root level, keeping every path and depth consistent', async () => {
    const project = PROJECT_A2;
    const a = await create(locations, ctxA, project, null, 'plot', 'RA');
    const z1 = await create(locations, ctxA, project, a.id, 'zone', 'Z1');
    const z2 = await create(locations, ctxA, project, z1.id, 'zone', 'Z2');
    const z4 = await create(locations, ctxA, project, z2.id, 'zone', 'Z4');
    const z3 = await create(locations, ctxA, project, a.id, 'zone', 'Z3');
    const building = await create(locations, ctxA, project, z3.id, 'building', 'B');
    const floor = await create(locations, ctxA, project, building.id, 'floor', 'F');
    await create(locations, ctxA, project, floor.id, 'unit', 'U');
    // A sibling whose code shares the moved root's prefix must stay where it is.
    await create(locations, ctxA, project, z3.id, 'building', 'B2');

    // Down: RA/Z3/B (depth 2) goes under RA/Z1/Z2/Z4 (depth 3): new depth 4, delta +2.
    await locations.moveNode(ctxA, building.id, { newParentId: z4.id });
    const afterDown = await layoutOf(project, ['RA', 'B']);
    expect(Object.keys(afterDown)).toEqual([
      '/RA',
      '/RA/Z1',
      '/RA/Z1/Z2',
      '/RA/Z1/Z2/Z4',
      '/RA/Z1/Z2/Z4/B',
      '/RA/Z1/Z2/Z4/B/F',
      '/RA/Z1/Z2/Z4/B/F/U',
      '/RA/Z3',
      '/RA/Z3/B2',
    ]);
    expect(depthsAgreeWithPaths(afterDown)).toBe(true);
    expect(Object.keys(afterDown).some((path) => path.startsWith('/RA/Z3/B/'))).toBe(false);

    // Up: to the root level (a building may be a root): depth 0, delta -4.
    await locations.moveNode(ctxA, building.id, { newParentId: null });
    const afterUp = await layoutOf(project, ['RA', 'B']);
    expect(Object.keys(afterUp)).toEqual([
      '/B',
      '/B/F',
      '/B/F/U',
      '/RA',
      '/RA/Z1',
      '/RA/Z1/Z2',
      '/RA/Z1/Z2/Z4',
      '/RA/Z3',
      '/RA/Z3/B2',
    ]);
    expect(depthsAgreeWithPaths(afterUp)).toBe(true);
    expect(afterUp['/B']).toBe(0);

    // Every live row still satisfies path/depth agreement, in the database's own terms.
    const { rows } = await fixture.postgres.adminPool.query<{ bad: string }>(
      `select count(*)::text as bad from location_nodes
        where project_id = $1 and deleted_at is null
          and depth <> array_length(string_to_array(path, '/'), 1) - 2`,
      [project],
    );
    expect(rows[0]?.bad).toBe('0');
  });

  it('refuses a move that would push the deepest descendant past 32 levels, and changes nothing', async () => {
    const project = PROJECT_A2;
    const root = await create(locations, ctxA, project, null, 'plot', 'LIM');
    const chain = await Array.from({ length: MAX_LEVELS - NEAR_LIMIT_MARGIN }).reduce<
      Promise<StructureNode>
    >(
      async (parent, _unused, index) =>
        create(locations, ctxA, project, (await parent).id, 'zone', `C${String(index)}`),
      Promise.resolve(root),
    );
    const subRoot = await create(locations, ctxA, project, null, 'zone', 'SUBROOT');
    const mid = await create(locations, ctxA, project, subRoot.id, 'zone', 'M1');
    await create(locations, ctxA, project, mid.id, 'zone', 'M2');
    const before = await layoutOf(project, ['LIM', 'SUBROOT']);

    const error = await failureOf(locations.moveNode(ctxA, subRoot.id, { newParentId: chain.id }));

    expect(error).toMatchObject({ reason: 'DEPTH_EXCEEDED', status: HTTP_UNPROCESSABLE });
    expect(await layoutOf(project, ['LIM', 'SUBROOT'])).toEqual(before);
  });

  it('renaming a code rewrites the subtree paths and leaves depths alone', async () => {
    const project = PROJECT_A2;
    const root = await create(locations, ctxA, project, null, 'plot', 'REN');
    const zone = await create(locations, ctxA, project, root.id, 'zone', 'OLD');
    await create(locations, ctxA, project, zone.id, 'building', 'BB');

    await locations.renameNode(ctxA, zone.id, { code: 'new' });

    const layout = await layoutOf(project, ['REN']);
    expect(Object.keys(layout).filter((path) => path.startsWith('/REN'))).toEqual([
      '/REN',
      '/REN/NEW',
      '/REN/NEW/BB',
    ]);
    expect(depthsAgreeWithPaths(layout)).toBe(true);
  });
});

describe('the archive chain (real Postgres)', () => {
  it('archives bottom-up, refuses a parent with live children, frees the code and hides archived nodes from reads', async () => {
    const project = PROJECT_A1;
    const root = await create(locations, ctxA, project, null, 'plot', 'ARC');
    const zone = await create(locations, ctxA, project, root.id, 'zone', 'Z');
    const building = await create(locations, ctxA, project, zone.id, 'building', 'B');

    const blocked = await failureOf(locations.archiveNode(ctxA, zone.id));
    expect(blocked).toMatchObject({ reason: 'HAS_CHILDREN', status: HTTP_CONFLICT });
    expect(mapExceptionToProblem(blocked, PROBLEM_CONTEXT).problem.code).toBe('CONFLICT');

    await locations.archiveNode(ctxA, building.id);
    expect((await locations.getSubtree(ctxA, project, '/ARC')).map((node) => node.path)).toEqual([
      '/ARC',
      '/ARC/Z',
    ]);
    expect(await locations.listChildren(ctxA, zone.id)).toEqual([]);

    await locations.archiveNode(ctxA, zone.id);
    await locations.archiveNode(ctxA, root.id);
    expect(await locations.getSubtree(ctxA, project, '/ARC')).toEqual([]);
    const archived = await fixture.postgres.adminPool.query<{ n: string }>(
      `select count(*)::text as n from location_nodes where project_id = $1 and path like '/ARC%' and deleted_at is not null`,
      [project],
    );
    expect(archived.rows[0]?.n).toBe('3');

    // An archived node is gone for every API call, and its code can be used again.
    await expect(locations.archiveNode(ctxA, zone.id)).rejects.toMatchObject({
      reason: 'NODE_NOT_FOUND',
      status: HTTP_NOT_FOUND,
    });
    await expect(create(locations, ctxA, project, null, 'plot', 'ARC')).resolves.toMatchObject({
      path: '/ARC',
    });
  });

  it('an archived node cannot be a parent, a move target or a rename target', async () => {
    const project = PROJECT_A1;
    const root = await create(locations, ctxA, project, null, 'plot', 'GONE');
    const spare = await create(locations, ctxA, project, null, 'plot', 'SPARE');
    await locations.archiveNode(ctxA, root.id);

    const asParent = await failureOf(create(locations, ctxA, project, root.id, 'zone', 'X'));
    const asTarget = await failureOf(locations.moveNode(ctxA, spare.id, { newParentId: root.id }));
    const renamed = await failureOf(locations.renameNode(ctxA, root.id, { nameEn: 'Back' }));

    expect(asParent).toMatchObject({ reason: 'REFERENCE_INVALID' });
    expect(asTarget).toMatchObject({ reason: 'REFERENCE_INVALID' });
    expect(renamed).toMatchObject({ reason: 'NODE_NOT_FOUND' });
  });
});
