import { sql } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import type { ProtectedFileLookup } from '../attachment.orphan-sweep.js';
import type { AttachmentStatus } from '../attachment-status.js';

/**
 * Asks, as the sweeper role (`pm_attachment_sweeper`), whether a grant-protected file names a
 * storage key. Only that role may execute the function, and it answers with one status.
 */
export class DrizzleProtectedFileLookup implements ProtectedFileLookup {
  constructor(private readonly sweeper: Database) {}

  async statusOfKey(
    scope: { readonly tenantId: string; readonly projectId: string },
    storageKey: string,
  ): Promise<AttachmentStatus | undefined> {
    const { rows } = await this.sweeper.withScope(
      { tenantId: scope.tenantId, projectId: scope.projectId },
      (tx) =>
        tx.execute<{ status: AttachmentStatus | null }>(
          sql`select pm_grants.attachment_status_of_key(${storageKey}) as status`,
        ),
    );
    return rows[0]?.status ?? undefined;
  }
}
