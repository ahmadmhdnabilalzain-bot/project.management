import { sql } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import type { ProtectedFileLookup, SweepTenants } from '../attachment.orphan-sweep.js';
import type { AttachmentStatus } from '../attachment-status.js';

/**
 * What the sweeper's own login (`pm_attachment_sweeper`) may ask about a stored object. It reads no
 * row of a finished file: definer functions answer, one for the file a key names (inside the tenant
 * and project of the key) and two for the tenants this database has.
 */
export class SweeperOrphanLookup implements ProtectedFileLookup, SweepTenants {
  constructor(private readonly database: Database) {}

  async statusOfKey(
    scope: { readonly tenantId: string; readonly projectId: string },
    storageKey: string,
  ): Promise<AttachmentStatus | undefined> {
    const { rows } = await this.database.withScope(scope, (tx) =>
      tx.execute<{ status: AttachmentStatus | null }>(
        sql`select pm_grants.attachment_status_of_key(${storageKey}) as status`,
      ),
    );
    return rows[0]?.status ?? undefined;
  }

  async tenantExists(tenantId: string): Promise<boolean> {
    const { rows } = await this.database.withTenant(tenantId, (tx) =>
      tx.execute<{ known: boolean }>(sql`select public.installation_has_tenant() as known`),
    );
    return rows[0]?.known === true;
  }

  async holdsAnyTenant(): Promise<boolean> {
    const { rows } = await this.database.client.execute<{ state: string }>(
      sql`select public.installation_tenant_state() as state`,
    );
    return rows[0]?.state !== 'none';
  }
}
