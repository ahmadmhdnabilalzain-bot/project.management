/**
 * The files the rescan has work on, anywhere in the installation: confirmed uploads that still have
 * no verdict, and infected or refused ones whose object is not removed yet. Read with the
 * application's own login (`pm_app`) and nothing more: one project at a time, and for files on
 * grant-protected records one company at a time, so row-level security binds every read.
 */
import { and, asc, eq, isNotNull, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import type { Database } from '../../platform/database/database.js';
import {
  attachments,
  grtAttachments,
  organisations,
  participants,
  projects,
  prvAttachments,
} from '../../platform/database/schema/index.js';
import type { AttachmentScope } from './attachment.repository.js';

export interface WaitingFile extends AttachmentScope {
  readonly id: string;
  readonly createdAt: Date;
  /** `scan`: no verdict yet. `remove`: infected or refused, and its object may still be stored. */
  readonly work: 'scan' | 'remove';
}

export interface WaitingFilter {
  /** Leaves alone what changed after this: its confirmation is most likely still scanning it. */
  readonly idleSince: Date;
  /** The same for a file whose scan failed: it is tried again no sooner than this allows. */
  readonly retryIdleSince: Date;
  /** A file whose scan failed this often is left for a person. */
  readonly maxAttempts: number;
  readonly now: Date;
}

export class WaitingFiles {
  constructor(private readonly database: Database) {}

  async list(filter: WaitingFilter): Promise<WaitingFile[]> {
    const { rows } = await this.database.client.execute<{ id: string | null }>(
      sql`select public.installation_tenant_id() as id`,
    );
    const tenantId = rows[0]?.id;
    if (tenantId === undefined || tenantId === null) {
      return [];
    }
    const found = await this.database.withTenant(tenantId, (tx) =>
      tx.select({ id: projects.id }).from(projects).orderBy(asc(projects.id)),
    );
    const files: WaitingFile[] = await this.privateFiles(tenantId, filter);
    for (const { id: projectId } of found) {
      files.push(...(await this.ofProject({ tenantId, projectId }, filter)));
    }
    return files;
  }

  /** Private files have no project: one company at a time, which is all row security shows. */
  private async privateFiles(tenantId: string, filter: WaitingFilter): Promise<WaitingFile[]> {
    const holders = await this.database.withTenant(tenantId, (tx) =>
      tx.select({ id: organisations.id }).from(organisations).orderBy(asc(organisations.id)),
    );
    const files: WaitingFile[] = [];
    for (const { id: ownerOrgId } of holders) {
      const home = { tenantId, ownerOrgId };
      const own = await this.database.withScope({ tenantId, partyOrgId: ownerOrgId }, (tx) =>
        tx
          .select(columnsOf(prvAttachments))
          .from(prvAttachments)
          .where(hasWork(prvAttachments, filter)),
      );
      files.push(...own.map((file) => ({ ...home, ...file })));
    }
    return files;
  }

  private async ofProject(
    scope: { readonly tenantId: string; readonly projectId: string },
    filter: WaitingFilter,
  ): Promise<WaitingFile[]> {
    const { shared, companies } = await this.database.withScope(scope, async (tx) => ({
      shared: await tx
        .select(columnsOf(attachments))
        .from(attachments)
        .where(hasWork(attachments, filter)),
      companies: await tx.selectDistinct({ id: participants.organisationId }).from(participants),
    }));
    const files: WaitingFile[] = shared.map((file) => ({ ...scope, ...file }));
    for (const { id: partyOrgId } of companies) {
      const bound = { ...scope, partyOrgId };
      const own = await this.database.withScope(bound, (tx) =>
        tx
          .select(columnsOf(grtAttachments))
          .from(grtAttachments)
          // Only the company that added a file changes it.
          .where(
            and(hasWork(grtAttachments, filter), eq(grtAttachments.uploadedOrgId, partyOrgId)),
          ),
      );
      files.push(...own.map((file) => ({ ...bound, protectedFor: partyOrgId, ...file })));
    }
    return files;
  }
}

type FileTable = typeof attachments | typeof grtAttachments | typeof prvAttachments;

const columnsOf = (table: FileTable) => ({
  id: table.id,
  createdAt: table.createdAt,
  work: sql<WaitingFile['work']>`case when ${table.status} = 'quarantined'
      or (${table.status} = 'scan_failed' and ${table.refusalReason} is null)
    then 'scan' else 'remove' end`,
});

function hasWork(table: FileTable, filter: WaitingFilter) {
  const unleased = or(
    isNull(table.completionLeaseUntil),
    lte(table.completionLeaseUntil, filter.now),
  );
  return or(
    and(eq(table.status, 'quarantined'), lte(table.updatedAt, filter.idleSince), unleased),
    // A scan cut off midway: it may pass the next time.
    and(
      eq(table.status, 'scan_failed'),
      isNull(table.refusalReason),
      lt(table.scanAttempts, filter.maxAttempts),
      lte(table.updatedAt, filter.retryIdleSince),
      unleased,
    ),
    and(
      or(eq(table.status, 'infected'), isNotNull(table.refusalReason)),
      ne(table.status, 'deleted'),
      isNull(table.objectRemovedAt),
      lte(table.updatedAt, filter.idleSince),
    ),
  );
}
