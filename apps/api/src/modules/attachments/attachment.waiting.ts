/**
 * The confirmed uploads that still have no verdict, anywhere in the installation, read with the
 * application's own login (`pm_app`) and nothing more: one project at a time, and for files on
 * grant-protected records one company at a time, so row-level security binds every read.
 */
import { and, asc, eq, isNull, lte, or, sql } from 'drizzle-orm';
import type { Database } from '../../platform/database/database.js';
import {
  attachments,
  grtAttachments,
  participants,
  projects,
} from '../../platform/database/schema/index.js';
import type { AttachmentScope } from './attachment.repository.js';

export interface WaitingFile extends AttachmentScope {
  readonly id: string;
  readonly createdAt: Date;
}

export interface WaitingFilter {
  /** Leaves alone what changed after this: its confirmation is most likely still scanning it. */
  readonly idleSince: Date;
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
    const files: WaitingFile[] = [];
    for (const { id: projectId } of found) {
      files.push(...(await this.ofProject({ tenantId, projectId }, filter)));
    }
    return files;
  }

  private async ofProject(
    scope: { readonly tenantId: string; readonly projectId: string },
    filter: WaitingFilter,
  ): Promise<WaitingFile[]> {
    const { shared, companies } = await this.database.withScope(scope, async (tx) => ({
      shared: await tx
        .select({ id: attachments.id, createdAt: attachments.createdAt })
        .from(attachments)
        .where(waiting(attachments, filter)),
      companies: await tx
        .selectDistinct({ id: participants.organisationId })
        .from(participants),
    }));
    const files: WaitingFile[] = shared.map((file) => ({ ...scope, ...file }));
    for (const { id: partyOrgId } of companies) {
      const bound = { ...scope, partyOrgId };
      const own = await this.database.withScope(bound, (tx) =>
        tx
          .select({ id: grtAttachments.id, createdAt: grtAttachments.createdAt })
          .from(grtAttachments)
          // Only the company that added a file changes it.
          .where(
            and(waiting(grtAttachments, filter), eq(grtAttachments.uploadedOrgId, partyOrgId)),
          ),
      );
      files.push(...own.map((file) => ({ ...bound, ...file })));
    }
    return files;
  }
}

function waiting(
  table: typeof attachments | typeof grtAttachments,
  { idleSince, now }: WaitingFilter,
) {
  return and(
    eq(table.status, 'quarantined'),
    lte(table.updatedAt, idleSince),
    or(isNull(table.completionLeaseUntil), lte(table.completionLeaseUntil, now)),
  );
}
