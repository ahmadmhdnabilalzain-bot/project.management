import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { locationNodes, wbsNodes } from '../src/platform/database/schema/index.js';
import {
  ACTOR,
  ACTOR_B,
  createNode as create,
  ctxA,
  ctxB,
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

beforeAll(async () => {
  fixture = await provisionProjectStructureFixture();
  ({ database, locations } = fixture);
  // Rows for tenant A to look at: one location tree and a WBS root.
  const plot = await create(locations, ctxA, PROJECT_A1, null, 'plot', 'Q');
  await create(locations, ctxA, PROJECT_A1, plot.id, 'zone', 'Z');
  await create(fixture.wbs, ctxA, PROJECT_A1, null, 'project', 'PRJ');
});

afterAll(async () => {
  await fixture.postgres.stop();
});

const adminExec = (statement: string, params?: unknown[]): Promise<void> =>
  fixture.adminExec(statement, params);

describe('integrity enforced by the database itself', () => {
  it('rejects a parent in another project (composite foreign key), whatever the service does', async () => {
    const parent = await create(locations, ctxA, PROJECT_A1, null, 'zone', 'FKZ');

    const attempt = adminExec(
      `insert into location_nodes (tenant_id, project_id, parent_id, node_type, code, name_en, path, depth, created_by, updated_by)
       values ($1, $2, $3, 'building', 'B', 'B', '/FKZ/B', 1, $4, $4)`,
      [TENANT_A, PROJECT_A2, parent.id, ACTOR],
    );

    await expect(attempt).rejects.toThrow('location_nodes_parent_same_project_fk');
  });

  it('rejects a parent in another tenant (composite foreign key)', async () => {
    const parent = await create(locations, ctxA, PROJECT_A1, null, 'zone', 'FKT');

    const attempt = adminExec(
      `insert into location_nodes (tenant_id, project_id, parent_id, node_type, code, name_en, path, depth, created_by, updated_by)
       values ($1, $2, $3, 'building', 'B', 'B', '/FKT/B', 1, $4, $4)`,
      [TENANT_B, PROJECT_B1, parent.id, ACTOR_B],
    );

    await expect(attempt).rejects.toThrow('location_nodes_parent_same_project_fk');
  });

  it('rejects a duplicate live path and allows it again after the first is archived', async () => {
    const insert = `insert into location_nodes (tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
                    values ($1, $2, 'plot', 'DUP', 'Dup', '/DUP', 0, $3, $3)`;
    await adminExec(insert, [TENANT_A, PROJECT_A1, ACTOR]);

    await expect(adminExec(insert, [TENANT_A, PROJECT_A1, ACTOR])).rejects.toThrow(
      /location_nodes_project_path_live_uq/,
    );
    await adminExec(
      `update location_nodes set deleted_at = now() where path = '/DUP' and project_id = $1`,
      [PROJECT_A1],
    );
    await expect(adminExec(insert, [TENANT_A, PROJECT_A1, ACTOR])).resolves.toBeUndefined();
  });

  it.each([
    ['a code with a slash', `'plot', 'a/b', 'X', '/a/b', 0`, 'location_nodes_code_valid'],
    ['an unknown node type', `'spaceship', 'S', 'X', '/S', 0`, 'violates check constraint'],
    ['a floor at the root', `'floor', 'F', 'X', '/F', 0`, 'location_nodes_root_type_valid'],
    [
      'a path that does not end with the code',
      `'plot', 'C', 'X', '/other', 0`,
      /location_nodes_path_ends_with_code/,
    ],
    [
      'a root with a non-zero depth',
      `'plot', 'D', 'X', '/D', 1`,
      /location_nodes_depth_matches_parent/,
    ],
  ])('rejects %s', async (_label, values, expected) => {
    const attempt = adminExec(
      `insert into location_nodes (tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
       select $1, $2, v.t, v.c, v.n, v.p, v.d, $3, $3 from (values (${values})) as v(t, c, n, p, d)`,
      [TENANT_A, PROJECT_A1, ACTOR],
    );

    await expect(attempt).rejects.toThrow(expected);
  });

  it('allows a single live WBS root per project at the database level', async () => {
    const insert = `insert into wbs_nodes (tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
                    values ($1, $2, 'project', $3, 'Root', '/' || $3, 0, $4, $4)`;
    await adminExec(insert, [TENANT_B, PROJECT_B1, 'R1', ACTOR_B]);

    await expect(adminExec(insert, [TENANT_B, PROJECT_B1, 'R2', ACTOR_B])).rejects.toThrow(
      /wbs_nodes_project_root_live_uq/,
    );
  });
});

describe('tenant isolation (row-level security) on both trees', () => {
  const tables = [
    { name: 'location_nodes', table: locationNodes },
    { name: 'wbs_nodes', table: wbsNodes },
  ] as const;

  it.each(tables)(
    'tenant B sees none of tenant A rows in $name, and a query without tenant context sees none',
    async ({ table }) => {
      const asA = await database.withTenant(TENANT_A, (tx) =>
        tx.select({ id: table.id }).from(table),
      );
      const asB = await database.withTenant(TENANT_B, (tx) =>
        tx.select({ id: table.id }).from(table).where(eq(table.projectId, PROJECT_A1)),
      );
      const none = await database.client.select({ id: table.id }).from(table);

      expect(asA.length).toBeGreaterThan(0);
      expect(asB).toEqual([]);
      expect(none).toEqual([]);
    },
  );

  it.each(tables)(
    'refuses to insert a $name row for another tenant, or to move a row to another tenant',
    async ({ name }) => {
      const insertForB = database.withTenant(TENANT_A, (tx) =>
        tx.execute(
          sql.raw(
            `insert into ${name} (tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
           values ('${TENANT_B}', '${PROJECT_B1}', '${name === 'wbs_nodes' ? 'project' : 'plot'}', 'SMUGGLE', 'S', '/SMUGGLE', 0, '${ACTOR_B}', '${ACTOR_B}')`,
          ),
        ),
      );
      const retarget = database.withTenant(TENANT_A, (tx) =>
        tx.execute(
          sql.raw(
            `update ${name} set tenant_id = '${TENANT_B}' where project_id = '${PROJECT_A1}'`,
          ),
        ),
      );

      expect((await failureMessage(insertForB)).toLowerCase()).toContain('row-level security');
      expect((await failureMessage(retarget)).toLowerCase()).toContain('row-level security');
    },
  );

  it('services of tenant B cannot read, ancestors-walk, or write into tenant A projects', async () => {
    const [aNode] = await locations.getSubtree(ctxA, PROJECT_A1, '/Q');
    expect(aNode).toBeDefined();

    await expect(locations.getSubtree(ctxB, PROJECT_A1, '/Q')).rejects.toMatchObject({
      reason: 'PROJECT_NOT_FOUND',
      status: 404,
      code: 'NOT_FOUND',
    });
    await expect(locations.getAncestors(ctxB, aNode?.id ?? '')).rejects.toMatchObject({
      reason: 'NODE_NOT_FOUND',
    });
    await expect(
      locations.renameNode(
        ctxB,
        aNode?.id ?? '',
        { nameEn: 'Hijacked' },
        { projectId: PROJECT_A1, expectedRowVersion: 1 },
      ),
    ).rejects.toMatchObject({
      reason: 'NODE_NOT_FOUND',
    });
    await expect(create(locations, ctxB, PROJECT_A1, null, 'plot', 'Evil')).rejects.toMatchObject({
      reason: 'PROJECT_NOT_FOUND',
    });
    await expect(
      create(locations, ctxB, PROJECT_A1, aNode?.id ?? null, 'zone', 'Evil'),
    ).rejects.toMatchObject({
      reason: 'PROJECT_NOT_FOUND',
    });
  });

  it('rejects a parent from another project of the same tenant, in the service', async () => {
    const foreign = await create(locations, ctxA, PROJECT_A2, null, 'plot', 'FOREIGN');

    await expect(
      create(locations, ctxA, PROJECT_A1, foreign.id, 'zone', 'Z'),
    ).rejects.toMatchObject({
      reason: 'REFERENCE_INVALID',
    });
    await expect(
      locations.moveNode(ctxA, (await create(locations, ctxA, PROJECT_A1, null, 'zone', 'MV')).id, {
        newParentId: foreign.id,
      }),
    ).rejects.toMatchObject({
      reason: 'REFERENCE_INVALID',
    });
  });
});
