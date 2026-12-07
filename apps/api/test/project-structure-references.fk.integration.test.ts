import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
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
  failureOf,
} from './support/project-structure-fixture.js';

let fixture: ProjectStructureFixture;
let database: ProjectStructureFixture['database'];
let locations: ProjectStructureFixture['locations'];
let wbs: ProjectStructureFixture['wbs'];

const PROBLEM_CONTEXT = { requestId: 'req-1', instance: '/projects/x/location-nodes' };
const HTTP_NOT_FOUND = 404;
const HTTP_UNPROCESSABLE = 422;

beforeAll(async () => {
  fixture = await provisionProjectStructureFixture();
  ({ database, locations, wbs } = fixture);
});

afterAll(async () => {
  await fixture.postgres.stop();
});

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
