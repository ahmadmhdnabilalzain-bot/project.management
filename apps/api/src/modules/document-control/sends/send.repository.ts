import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { projects } from '../../../platform/database/schema/projects.js';
import { grtAttachments } from '../../../platform/database/schema/attachments.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { participants } from '../../../platform/database/schema/participants.js';
import { users } from '../../../platform/database/schema/users.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { submittalRevisions, submittals } from '../submittals/submittal.schema.js';
import { transmittals } from '../transmittals/transmittal.schema.js';
import { subcontractorContacts, submittalSendFiles, submittalSends } from './send.schema.js';

export type ContactRow = typeof subcontractorContacts.$inferSelect;
export type SendRow = typeof submittalSends.$inferSelect;
export type SendFileRow = typeof submittalSendFiles.$inferSelect;

export interface ContactWithNames extends ContactRow {
  readonly subcontractorName: string;
  readonly addedByName: string;
  readonly confirmedByName: string | null;
}

export interface SendWithNames extends SendRow {
  readonly revisionNo: number;
  readonly contactName: string | null;
  readonly subcontractorName: string;
  readonly sentByName: string;
  /** Null for what was sent before sends had transmittals. */
  readonly transmittalRef: string | null;
}

export interface StoredFile {
  readonly attachmentId: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly filename: string;
  readonly storageKey: string;
}

/** Row security keeps every statement to the company the transaction is bound to. */
export class SendRepository {
  async contacts(
    tx: TenantTransaction,
    projectId: string,
    filter: { readonly organisationId?: string; readonly id?: string } = {},
  ): Promise<ContactWithNames[]> {
    const added = alias(users, 'added_by');
    const confirmed = alias(users, 'confirmed_by_user');
    const rows = await tx
      .select({
        contact: subcontractorContacts,
        subcontractorName: organisations.legalNameEn,
        addedByName: added.displayName,
        confirmedByName: confirmed.displayName,
      })
      .from(subcontractorContacts)
      .innerJoin(organisations, eq(organisations.id, subcontractorContacts.subcontractorOrgId))
      .innerJoin(added, eq(added.id, subcontractorContacts.createdBy))
      .leftJoin(confirmed, eq(confirmed.id, subcontractorContacts.confirmedBy))
      .where(
        and(
          eq(subcontractorContacts.projectId, projectId),
          filter.organisationId === undefined
            ? undefined
            : eq(subcontractorContacts.subcontractorOrgId, filter.organisationId),
          filter.id === undefined ? undefined : eq(subcontractorContacts.id, filter.id),
        ),
      )
      .orderBy(asc(organisations.legalNameEn), asc(subcontractorContacts.name));
    return rows.map(({ contact, ...names }) => ({ ...contact, ...names }));
  }

  /** Holds the row, so that two changes of one contact follow each other. */
  async lockContact(tx: TenantTransaction, projectId: string, id: string) {
    const [row] = await tx
      .select()
      .from(subcontractorContacts)
      .where(and(eq(subcontractorContacts.projectId, projectId), eq(subcontractorContacts.id, id)))
      .for('update');
    return row ?? null;
  }

  /** `false`: the company already holds this address. */
  async insertContact(
    tx: TenantTransaction,
    row: typeof subcontractorContacts.$inferInsert,
  ): Promise<boolean> {
    const inserted = await tx
      .insert(subcontractorContacts)
      .values(row)
      .onConflictDoNothing()
      .returning({ id: subcontractorContacts.id });
    return inserted.length === 1;
  }

  async updateContact(
    tx: TenantTransaction,
    id: string,
    changes: Partial<typeof subcontractorContacts.$inferInsert>,
  ): Promise<void> {
    await tx
      .update(subcontractorContacts)
      .set({ ...changes, rowVersion: sql`${subcontractorContacts.rowVersion} + 1` })
      .where(eq(subcontractorContacts.id, id));
  }

  /** A company on the project that has no login: whom the main contractor acts for (L-061). */
  async recordOnlyParticipantOf(
    tx: TenantTransaction,
    projectId: string,
    orgId: string,
  ): Promise<string | null> {
    const rows = await tx
      .select({ id: participants.id })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, orgId),
          eq(participants.accessMode, 'record_only'),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      );
    return rows[0]?.id ?? null;
  }

  /** The subcontractor a revision names, or null. */
  async subcontractorOf(tx: TenantTransaction, revisionId: string): Promise<string | null> {
    const [row] = await tx
      .select({ org: submittalRevisions.subcontractorOrgId })
      .from(submittalRevisions)
      .where(eq(submittalRevisions.id, revisionId));
    return row?.org ?? null;
  }

  /** The stored files behind these attachments of a revision that are ready to be read. */
  async files(
    tx: TenantTransaction,
    attachmentIds: readonly string[],
  ): Promise<readonly StoredFile[]> {
    if (attachmentIds.length === 0) return [];
    const rows = await tx
      .select()
      .from(grtAttachments)
      .where(
        and(inArray(grtAttachments.id, [...attachmentIds]), eq(grtAttachments.status, 'clean')),
      );
    return rows.flatMap((row) =>
      row.sha256 === null
        ? []
        : [
            {
              attachmentId: row.id,
              sha256: row.sha256,
              sizeBytes: row.sizeBytes,
              filename: row.originalFilename,
              storageKey: row.storageKey,
            },
          ],
    );
  }

  async sentSince(tx: TenantTransaction, orgId: string, since: Date): Promise<number> {
    const [row] = await tx
      .select({ sends: count() })
      .from(submittalSends)
      .where(and(eq(submittalSends.ownerOrgId, orgId), gt(submittalSends.createdAt, since)));
    return row?.sends ?? 0;
  }

  async insertSend(
    tx: TenantTransaction,
    send: typeof submittalSends.$inferInsert,
    files: readonly (typeof submittalSendFiles.$inferInsert)[],
  ): Promise<void> {
    await tx.insert(submittalSends).values(send);
    await tx.insert(submittalSendFiles).values([...files]);
  }

  async transmittalRefOf(tx: TenantTransaction, id: string): Promise<string | null> {
    const [row] = await tx
      .select({ ref: transmittals.ref })
      .from(transmittals)
      .where(eq(transmittals.id, id));
    return row?.ref ?? null;
  }

  async sends(
    tx: TenantTransaction,
    filter: { readonly submittalId?: string; readonly id?: string },
  ): Promise<SendWithNames[]> {
    const rows = await tx
      .select({
        send: submittalSends,
        revisionNo: submittalRevisions.revisionNo,
        contactName: subcontractorContacts.name,
        subcontractorName: organisations.legalNameEn,
        sentByName: users.displayName,
        transmittalRef: transmittals.ref,
      })
      .from(submittalSends)
      .leftJoin(transmittals, eq(transmittals.id, submittalSends.transmittalId))
      .innerJoin(submittalRevisions, eq(submittalRevisions.id, submittalSends.revisionId))
      .innerJoin(subcontractorContacts, eq(subcontractorContacts.id, submittalSends.contactId))
      .innerJoin(organisations, eq(organisations.id, subcontractorContacts.subcontractorOrgId))
      .innerJoin(users, eq(users.id, submittalSends.sentBy))
      .where(
        and(
          filter.submittalId === undefined
            ? undefined
            : eq(submittalSends.submittalId, filter.submittalId),
          filter.id === undefined ? undefined : eq(submittalSends.id, filter.id),
        ),
      )
      .orderBy(desc(submittalSends.createdAt), desc(submittalSends.id));
    return rows.map(({ send, ...names }) => ({ ...send, ...names }));
  }

  async filesOf(tx: TenantTransaction, sendIds: readonly string[]): Promise<SendFileRow[]> {
    if (sendIds.length === 0) return [];
    return tx
      .select()
      .from(submittalSendFiles)
      .where(inArray(submittalSendFiles.sendId, [...sendIds]))
      .orderBy(asc(submittalSendFiles.filename));
  }

  /** Everything the worker needs to write one message, read in the sender's company. */
  async outgoing(tx: TenantTransaction, sendId: string) {
    const [row] = await tx
      .select({
        transmittalRef: transmittals.ref,
        send: submittalSends,
        contact: subcontractorContacts,
        senderName: users.displayName,
        companyName: organisations.legalNameEn,
        projectName: projects.name,
        reference: submittals.ref,
        revisionNo: submittalRevisions.revisionNo,
        titleEn: submittalRevisions.titleEn,
        titleAr: submittalRevisions.titleAr,
      })
      .from(submittalSends)
      .leftJoin(transmittals, eq(transmittals.id, submittalSends.transmittalId))
      .innerJoin(subcontractorContacts, eq(subcontractorContacts.id, submittalSends.contactId))
      .innerJoin(users, eq(users.id, submittalSends.sentBy))
      .innerJoin(organisations, eq(organisations.id, submittalSends.ownerOrgId))
      .innerJoin(projects, eq(projects.id, submittalSends.projectId))
      .innerJoin(submittals, eq(submittals.id, submittalSends.submittalId))
      .innerJoin(submittalRevisions, eq(submittalRevisions.id, submittalSends.revisionId))
      .where(eq(submittalSends.id, sendId));
    return row ?? null;
  }

  /** Whether the company already holds this address on the project, under any key. */
  async holdsAddress(tx: TenantTransaction, projectId: string, hashes: readonly string[]) {
    const rows = await tx
      .select({ id: subcontractorContacts.id })
      .from(subcontractorContacts)
      .where(
        and(
          eq(subcontractorContacts.projectId, projectId),
          ne(subcontractorContacts.state, 'retired'),
          inArray(subcontractorContacts.emailHash, [...hashes]),
        ),
      );
    return rows.length > 0;
  }

  /** The projects a company takes part in. */
  async projectsOf(tx: TenantTransaction, orgId: string): Promise<string[]> {
    const rows = await tx
      .selectDistinct({ id: participants.projectId })
      .from(participants)
      .where(and(eq(participants.organisationId, orgId), isNull(participants.deletedAt)));
    return rows.map((row) => row.id);
  }

  /** `false`: this send was already offered to the mail server once. */
  async claimHandover(tx: TenantTransaction, sendId: string): Promise<boolean> {
    const claimed = await tx
      .update(submittalSends)
      .set({ handedAt: sql`now()` })
      .where(and(eq(submittalSends.id, sendId), isNull(submittalSends.handedAt)))
      .returning({ id: submittalSends.id });
    return claimed.length === 1;
  }

  /** Counts the tries of a send, the one that asks included. */
  async countAttempt(tx: TenantTransaction, sendId: string): Promise<number> {
    const [row] = await tx
      .update(submittalSends)
      .set({ attempts: sql`${submittalSends.attempts} + 1` })
      .where(eq(submittalSends.id, sendId))
      .returning({ attempts: submittalSends.attempts });
    return row?.attempts ?? 0;
  }

  /** Whether the same files of the same revision were sent to the same contact afterwards. */
  async hasSameSince(
    tx: TenantTransaction,
    send: typeof submittalSends.$inferSelect,
    attachmentIds: readonly string[],
  ): Promise<boolean> {
    const later = await tx
      .select({ id: submittalSends.id })
      .from(submittalSends)
      .where(
        and(
          eq(submittalSends.revisionId, send.revisionId),
          eq(submittalSends.contactId, send.contactId),
          gt(submittalSends.createdAt, send.createdAt),
        ),
      );
    const files = await this.filesOf(
      tx,
      later.map((row) => row.id),
    );
    const wanted = attachmentIds.toSorted().join();
    return later.some(
      ({ id }) =>
        files
          .filter((file) => file.sendId === id)
          .map((file) => file.attachmentId)
          .toSorted()
          .join() === wanted,
    );
  }

  /** The server did not take it, for certain: it may be offered again. */
  async releaseHandover(tx: TenantTransaction, sendId: string): Promise<void> {
    await tx.update(submittalSends).set({ handedAt: null }).where(eq(submittalSends.id, sendId));
  }

  /** Name and hash of contacts retired before `before`, taken away. Returns their ids. */
  async eraseRetired(tx: TenantTransaction, before: Date): Promise<string[]> {
    const rows = await tx
      .update(subcontractorContacts)
      .set({
        name: null,
        emailHash: null,
        rowVersion: sql`${subcontractorContacts.rowVersion} + 1`,
      })
      .where(
        and(
          eq(subcontractorContacts.state, 'retired'),
          lt(subcontractorContacts.retiredAt, before),
          isNotNull(subcontractorContacts.name),
        ),
      )
      .returning({ id: subcontractorContacts.id });
    return rows.map((row) => row.id);
  }
}
