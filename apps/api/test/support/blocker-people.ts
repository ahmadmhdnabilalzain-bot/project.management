import { randomUUID } from 'node:crypto';
import type { BlockerFixture, Company } from './blocker-fixture.js';
import { PROJECT_A1, TENANT_A } from './project-structure-fixture.js';

export interface SeatRole {
  readonly roleKey: string;
  readonly conditions?: object;
}

/** A user with an account at the company, seated on a project with the given roles. */
export async function seatPerson(
  f: BlockerFixture,
  company: Company,
  roles: readonly SeatRole[],
  { userId = randomUUID(), projectId = PROJECT_A1 }: { userId?: string; projectId?: string } = {},
): Promise<string> {
  const sql = (text: string, values: unknown[]) => f.db.adminExec(text, values);
  await sql(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'P')
     on conflict (id) do nothing`,
    [userId, TENANT_A],
  );
  await sql(
    `insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)
     on conflict do nothing`,
    [TENANT_A, userId, company.orgId],
  );
  const { rows } = await f.db.postgres.adminPool.query<{ id: string }>(
    `insert into project_members (tenant_id, project_id, user_id, participant_id)
     select $1, $2, $3, id from participants where project_id = $2 and organisation_id = $4
     returning id`,
    [TENANT_A, projectId, userId, company.orgId],
  );
  for (const { roleKey, conditions = {} } of roles) {
    await sql(
      `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
       values ($1, $2, $3, $4)`,
      [TENANT_A, rows[0]?.id, roleKey, JSON.stringify(conditions)],
    );
  }
  return userId;
}
