import type { Pool } from 'pg';

/** Moves a record's dates into the past. No company can, so the triggers stand aside for it. */
export async function backdate(pool: Pool, text: string, values: unknown[]): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(text, values);
    await client.query('commit');
  } finally {
    client.release();
  }
}
