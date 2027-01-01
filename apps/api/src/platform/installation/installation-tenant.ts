import { sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';

/** The one tenant of this installation, for a job; `null` with none, or more than one. */
export async function installationTenant(
  database: Pick<Database, 'client'>,
): Promise<string | null> {
  const { rows } = await database.client.execute<{ id: string | null }>(
    sql`select public.installation_tenant_id() as id`,
  );
  return rows[0]?.id ?? null;
}
