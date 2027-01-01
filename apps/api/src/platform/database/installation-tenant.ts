import { sql } from 'drizzle-orm';
import type { Database } from './database.js';

/**
 * The tenant of this installation, for a job that has no request to take it from. `undefined`
 * when the installation holds no tenant, or more than one.
 */
export async function installationTenant(database: Database): Promise<string | undefined> {
  const found = await database.client.execute<{ id: string | null }>(
    sql`select public.installation_tenant_id() as id`,
  );
  return found.rows[0]?.id ?? undefined;
}
