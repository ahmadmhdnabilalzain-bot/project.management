import type { Pool } from 'pg';

/** As `pm_grants.hand_over_records` does it, which alone may change these columns. */
export async function handedTo(
  pool: Pool,
  organisationId: string,
  submittalId: string,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    for (const [table, column] of [
      ['submittals', 'id'],
      ['submittal_revisions', 'submittal_id'],
    ]) {
      await client.query(`update ${table} set owner_org_id = $1 where ${column} = $2`, [
        organisationId,
        submittalId,
      ]);
    }
    await client.query(
      `insert into record_party_grant
         (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
       select tenant_id, project_id, record_type, record_id, $1, 'originator', org_id
         from record_party_grant
        where grant_role = 'originator'
          and record_id in (select $2::uuid union
                            select id from submittal_revisions where submittal_id = $2)
       on conflict (tenant_id, project_id, record_type, record_id, org_id)
         do update set grant_role = 'originator'`,
      [organisationId, submittalId],
    );
  } finally {
    await client.query(`set session_replication_role = origin`);
    client.release();
  }
}
