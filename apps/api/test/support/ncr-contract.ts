import { randomUUID } from 'node:crypto';
import { backdate } from './backdate.js';
import { fixture, PROJECT, TENANT } from './ncr-stage.js';

/** A contract between two companies of the project; returns its id. */
export async function contract(
  kind: 'main' | 'subcontract',
  employerOrg: string,
  performerOrg: string,
) {
  const id = randomUUID();
  const seat = `(select id from participants where project_id = '${PROJECT}' and organisation_id = $1)`;
  await backdate(
    fixture.adminPool,
    `insert into contract (id, tenant_id, project_id, kind, reference, created_by_participant_id)
     values ('${id}', '${TENANT}', '${PROJECT}', '${kind}', 'C-${id}', ${seat})`,
    [employerOrg],
  );
  for (const [org, role] of [
    [employerOrg, 'employer'],
    [performerOrg, 'contractor'],
  ]) {
    await backdate(
      fixture.adminPool,
      `insert into contract_party (tenant_id, project_id, contract_id, participant_id, role)
       values ('${TENANT}', '${PROJECT}', '${id}', ${seat}, '${role ?? ''}')`,
      [org],
    );
  }
  return id;
}
