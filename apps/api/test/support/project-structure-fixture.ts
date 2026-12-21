import type { StructureNode } from '@pm/contracts';
import { TreeRepository } from '../../src/modules/project-structure/tree.repository.js';
import { TreeService } from '../../src/modules/project-structure/tree.service.js';
import type { ActorContext } from '../../src/modules/project-structure/project-structure.types.js';
import type { Database } from '../../src/platform/database/database.js';
import { type MigratedPostgres, startMigratedPostgres } from './migrated-postgres.js';

export const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const PROJECT_A1 = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
export const PROJECT_A2 = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';
export const PROJECT_B1 = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1';
export const ACTOR = '99999999-9999-4999-8999-999999999999';
/** The acting user of tenant B: user ids are globally unique, so it differs from `ACTOR`. */
export const ACTOR_B = '88888888-8888-4888-8888-888888888888';

export const ctxA: ActorContext = { tenantId: TENANT_A, actorUserId: ACTOR };
export const ctxB: ActorContext = { tenantId: TENANT_B, actorUserId: ACTOR_B };

const quietLogger = { info: () => undefined };

export interface ProjectStructureFixture {
  readonly postgres: MigratedPostgres;
  readonly database: Database;
  readonly locations: TreeService;
  readonly wbs: TreeService;
  /** Superuser statement (bypasses RLS): fixtures and constraint probes. */
  adminExec(statement: string, params?: unknown[]): Promise<void>;
}

/**
 * Real Postgres, every migration applied, two tenants and three projects
 * (A1 and A2 of tenant A, B1 of tenant B) and services running as `pm_app`.
 */
export async function provisionProjectStructureFixture(
  /** Connections of the `pm_app` pool. Race tests need several; one serialises every transaction. */
  poolMax = 1,
): Promise<ProjectStructureFixture> {
  const postgres = await startMigratedPostgres();
  const adminExec = async (statement: string, params: unknown[] = []): Promise<void> => {
    await postgres.adminPool.query(statement, params);
  };
  // Fixtures go in as the superuser: RLS (forced) does not apply to it.
  await adminExec(`insert into tenants (id, name) values ($1, 'Tenant A'), ($2, 'Tenant B')`, [
    TENANT_A,
    TENANT_B,
  ]);
  await adminExec(
    `insert into projects (id, tenant_id, name) values
       ($1, $4, 'A / Tower 1'), ($2, $4, 'A / Tower 2'), ($3, $5, 'B / Villa')`,
    [PROJECT_A1, PROJECT_A2, PROJECT_B1, TENANT_A, TENANT_B],
  );
  // The acting user exists in both tenants: created_by and updated_by are composite FKs to users.
  await adminExec(
    `insert into users (id, tenant_id, display_name) values ($1, $3, 'Actor A'), ($2, $4, 'Actor B')`,
    [ACTOR, ACTOR_B, TENANT_A, TENANT_B],
  );
  const database = postgres.createAppDatabase(poolMax);
  return {
    postgres,
    database,
    adminExec,
    locations: new TreeService('location', database, new TreeRepository('location'), quietLogger),
    wbs: new TreeService('wbs', database, new TreeRepository('wbs'), quietLogger),
  };
}

export const createNode = (
  service: TreeService,
  ctx: ActorContext,
  project: string,
  parentId: string | null,
  nodeType: string,
  code: string,
) => service.createNode(ctx, project, { parentId, nodeType, code, nameEn: `Name ${code}` });

export async function failureMessage(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt;
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    return cause instanceof Error ? cause.message : String(error);
  }
  throw new Error('expected the statement to fail');
}

/** The error a call rejects with; fails the test if the call succeeds. */
export async function failureOf(attempt: Promise<unknown>): Promise<unknown> {
  try {
    await attempt;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to fail');
}

/** The version precondition a client would send after reading `node` (project from the URL, `rowVersion` from the ETag). */
export const versionOf = (node: StructureNode) => ({
  projectId: node.projectId,
  expectedRowVersion: node.rowVersion,
});
