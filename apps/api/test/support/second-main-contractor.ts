import { IDS } from '../grants/grants-fixture.js';
import { fixture, SECOND_CONTRACTOR, userOf } from './submittal-world.js';

/** The database never moves the host mark or a party type once set, so triggers are off. */
export async function hostedByTheConsultantWithASecondMainContractor(): Promise<void> {
  const client = await fixture.postgres.adminPool.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    await client.query(`update participants set is_host = (organisation_id = $1)`, [
      IDS.consultant,
    ]);
    await client.query(
      `update participants set party_type = 'main_contractor' where organisation_id = $1`,
      [SECOND_CONTRACTOR],
    );
    await client.query(`update organisations set party_types = '{main_contractor}' where id = $1`, [
      SECOND_CONTRACTOR,
    ]);
    await client.query(
      `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
       select tenant_id, project_member_id, added.role, abac_conditions
         from project_member_roles,
           (values ('site_engineer')) as added (role)
        where project_member_id in (select id from project_members where user_id = $1)`,
      [userOf('rival')],
    );
  } finally {
    await client.query(`set session_replication_role = origin`);
    client.release();
  }
}
