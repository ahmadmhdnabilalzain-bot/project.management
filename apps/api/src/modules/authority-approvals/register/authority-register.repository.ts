/**
 * Storage of the register's commands and reads. Every method takes the caller's scoped transaction,
 * so the WSH policies keep each statement inside the tenant and the project. The generator has its
 * own repository (`authority-requirement.repository.ts`).
 */
import { and, asc, desc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import {
  attachments,
  authorityDocuments,
  authorityProjectProfiles,
  authorityRequirements,
  organisations,
  participants,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export type RequirementRow = typeof authorityRequirements.$inferSelect;
export type DocumentRow = typeof authorityDocuments.$inferSelect;
export type ProfileRow = typeof authorityProjectProfiles.$inferSelect;

/** A current document with the scan state of its file and who put the file there. */
export interface CurrentDocument {
  readonly document: DocumentRow;
  readonly fileStatus: string;
  readonly fileSuppliedByUserId: string;
}

export interface RequirementFilter {
  readonly stage?: string | undefined;
  readonly gate?: string | undefined;
  readonly kind?: string | undefined;
  readonly obtainedByOrgId?: string | undefined;
}

export interface ActiveParticipant {
  readonly organisationId: string;
  readonly partyType: string;
}

export type RequirementChanges = Partial<
  Pick<
    RequirementRow,
    | 'applicability'
    | 'applicabilityReason'
    | 'applicabilityBy'
    | 'obtainedByOrgId'
    | 'obtainedByReason'
    | 'decision'
    | 'waiverReason'
    | 'waiverRequestedBy'
    | 'waiverRequestedByOrgId'
    | 'waiverInstanceId'
    | 'waivedAt'
    | 'waivedBy'
  >
>;

export class AuthorityRegisterRepository {
  list(
    tx: TenantTransaction,
    projectId: string,
    filter: RequirementFilter = {},
  ): Promise<RequirementRow[]> {
    const t = authorityRequirements;
    const where: (SQL | undefined)[] = [
      eq(t.projectId, projectId),
      filter.stage === undefined ? undefined : eq(t.stage, filter.stage),
      filter.gate === undefined ? undefined : eq(t.gateKey, filter.gate),
      filter.kind === undefined ? undefined : eq(t.kind, filter.kind),
      filter.obtainedByOrgId === undefined
        ? undefined
        : eq(t.obtainedByOrgId, filter.obtainedByOrgId),
    ];
    return tx
      .select()
      .from(t)
      .where(and(...where))
      .orderBy(asc(t.seq));
  }

  async find(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<RequirementRow | null> {
    const query = tx
      .select()
      .from(authorityRequirements)
      .where(and(eq(authorityRequirements.projectId, projectId), eq(authorityRequirements.id, id)));
    const [row] = await (options.lock === true ? query.for('update') : query);
    return row ?? null;
  }

  /** For the engine's hooks, which know the record only; the scope still bounds the project. */
  async findInScope(
    tx: TenantTransaction,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<RequirementRow | null> {
    const query = tx.select().from(authorityRequirements).where(eq(authorityRequirements.id, id));
    const [row] = await (options.lock === true ? query.for('update') : query);
    return row ?? null;
  }

  async update(tx: TenantTransaction, id: string, changes: RequirementChanges, by: string | null) {
    await tx
      .update(authorityRequirements)
      .set({ ...changes, updatedAt: sql`now()`, updatedBy: by })
      .where(eq(authorityRequirements.id, id));
  }

  currentDocuments(tx: TenantTransaction, projectId: string): Promise<CurrentDocument[]> {
    return tx
      .select({
        document: authorityDocuments,
        fileStatus: attachments.status,
        fileSuppliedByUserId: attachments.uploadedBy,
      })
      .from(authorityDocuments)
      .innerJoin(attachments, eq(attachments.id, authorityDocuments.attachmentId))
      .where(
        and(eq(authorityDocuments.projectId, projectId), eq(authorityDocuments.status, 'current')),
      );
  }

  documentsOf(
    tx: TenantTransaction,
    projectId: string,
    requirementId: string,
  ): Promise<DocumentRow[]> {
    return tx
      .select()
      .from(authorityDocuments)
      .where(
        and(
          eq(authorityDocuments.projectId, projectId),
          eq(authorityDocuments.requirementId, requirementId),
        ),
      )
      .orderBy(desc(authorityDocuments.createdAt), desc(authorityDocuments.id));
  }

  /** The scan state of a file attached to this requirement; `null` for any other file. */
  async fileOf(
    tx: TenantTransaction,
    projectId: string,
    requirementId: string,
    attachmentId: string,
  ): Promise<string | null> {
    const [row] = await tx
      .select({ status: attachments.status })
      .from(attachments)
      .where(
        and(
          eq(attachments.id, attachmentId),
          eq(attachments.projectId, projectId),
          eq(attachments.recordType, 'authority_requirement'),
          eq(attachments.recordId, requirementId),
        ),
      );
    return row?.status ?? null;
  }

  async supersede(tx: TenantTransaction, documentId: string): Promise<void> {
    await tx
      .update(authorityDocuments)
      .set({ status: 'superseded' })
      .where(eq(authorityDocuments.id, documentId));
  }

  async insertDocument(
    tx: TenantTransaction,
    values: typeof authorityDocuments.$inferInsert,
  ): Promise<string> {
    const [row] = await tx
      .insert(authorityDocuments)
      .values(values)
      .returning({ id: authorityDocuments.id });
    if (row === undefined) throw new Error('The insert of a document returned no row.');
    return row.id;
  }

  async accept(tx: TenantTransaction, documentId: string, by: string, at: Date): Promise<void> {
    await tx
      .update(authorityDocuments)
      .set({ acceptedBy: by, acceptedAt: at })
      .where(eq(authorityDocuments.id, documentId));
  }

  async profile(
    tx: TenantTransaction,
    projectId: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<ProfileRow | null> {
    const query = tx
      .select()
      .from(authorityProjectProfiles)
      .where(eq(authorityProjectProfiles.projectId, projectId));
    const [row] = await (options.lock === true ? query.for('update') : query);
    return row ?? null;
  }

  /**
   * Inserts the first answer, or replaces the row the caller holds locked. `null` when a first
   * answer finds that another one got there while it was reading.
   */
  async saveProfile(
    tx: TenantTransaction,
    values: typeof authorityProjectProfiles.$inferInsert,
    { first }: { readonly first: boolean },
  ): Promise<ProfileRow | null> {
    const { tenantId: _tenant, projectId: _project, ...changes } = values;
    const target = [authorityProjectProfiles.tenantId, authorityProjectProfiles.projectId];
    const insert = tx.insert(authorityProjectProfiles).values(values);
    const [row] = await (
      first
        ? insert.onConflictDoNothing({ target })
        : insert.onConflictDoUpdate({ target, set: { ...changes, updatedAt: sql`now()` } })
    ).returning();
    if (row === undefined && !first) throw new Error('Saving the project facts returned no row.');
    return row ?? null;
  }

  activeParticipants(tx: TenantTransaction, projectId: string): Promise<ActiveParticipant[]> {
    return tx
      .select({
        organisationId: participants.organisationId,
        partyType: participants.partyType,
      })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(participants.createdAt, participants.id);
  }

  async isHostOrMainContractor(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<boolean> {
    const [found] = await tx
      .select({ host: organisations.tenantOwned, partyType: participants.partyType })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, organisationId),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      );
    return found?.host === true || found?.partyType === 'main_contractor';
  }

  async companyNames(
    tx: TenantTransaction,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await tx
      .select({ id: organisations.id, name: organisations.legalNameEn })
      .from(organisations)
      .where(inArray(organisations.id, [...ids]));
    return new Map(rows.map((row) => [row.id, row.name]));
  }
}
