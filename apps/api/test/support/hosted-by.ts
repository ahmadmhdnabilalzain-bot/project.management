import type { Pool } from 'pg';
import { IDS } from '../grants/grants-fixture.js';

/** The database never moves the host mark once set, so the test does with triggers off. */
export async function hostedByTheConsultant(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    await client.query(`update participants set is_host = (organisation_id = $1)`, [
      IDS.consultant,
    ]);
  } finally {
    await client.query(`set session_replication_role = origin`);
    client.release();
  }
}
