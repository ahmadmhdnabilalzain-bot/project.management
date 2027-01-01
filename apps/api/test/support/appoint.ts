import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { IDS } from '../grants/grants-fixture.js';
import { backdate } from './backdate.js';

/** Puts a subcontract of project A1 on the register: `employer` has appointed `appointee`. */
export async function appoint(pool: Pool, employer: string, appointee: string): Promise<void> {
  const contract = randomUUID();
  const participant = `(select id from participants
    where project_id = '${IDS.projectA1}' and organisation_id = $1 and status <> 'removed')`;
  await backdate(
    pool,
    `insert into contract (id, tenant_id, project_id, kind, reference, created_by_participant_id)
     values ('${contract}', '${IDS.tenantA}', '${IDS.projectA1}', 'subcontract',
       'SUB-${contract}', ${participant})`,
    [employer],
  );
  for (const [org, role] of [
    [employer, 'employer'],
    [appointee, 'contractor'],
  ]) {
    await backdate(
      pool,
      `insert into contract_party (tenant_id, project_id, contract_id, participant_id, role)
       values ('${IDS.tenantA}', '${IDS.projectA1}', '${contract}', ${participant}, '${role}')`,
      [org],
    );
  }
}
