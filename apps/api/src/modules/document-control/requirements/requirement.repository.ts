/** Reads and writes of the requirement tables. Row security keeps each to what the caller may see. */
import {
  type CertificateKind,
  makerKey,
  type RequirementBody,
  type RequirementClause,
} from '@pm/contracts';
import { and, asc, desc, eq } from 'drizzle-orm';
import { acceptedEquals } from '../submittals/offer/offer.schema.js';
import { submittalRevisions } from '../submittals/submittal.schema.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { specSections } from '../spec-sections/spec-section.schema.js';
import {
  requirementCertificates,
  requirementClauses,
  requirementDrafts,
  requirementMakers,
  requirementRevisions,
  requirementSystems,
} from './requirement.schema.js';

export type StoredDraft = typeof requirementDrafts.$inferSelect;
export type StoredSystem = typeof requirementSystems.$inferSelect;
export type StoredRevision = typeof requirementRevisions.$inferSelect;

export async function hasSection(
  tx: TenantTransaction,
  projectId: string,
  sectionId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: specSections.id })
    .from(specSections)
    .where(and(eq(specSections.projectId, projectId), eq(specSections.id, sectionId)));
  return rows.length > 0;
}

/** Locked, so that two saves or two issues of one draft take turns. */
export async function lockDraft(
  tx: TenantTransaction,
  projectId: string,
  systemCode: string,
): Promise<StoredDraft | undefined> {
  const [row] = await tx
    .select()
    .from(requirementDrafts)
    .where(
      and(eq(requirementDrafts.projectId, projectId), eq(requirementDrafts.systemCode, systemCode)),
    )
    .for('update');
  return row;
}

export async function insertDraft(
  tx: TenantTransaction,
  row: typeof requirementDrafts.$inferInsert,
): Promise<StoredDraft | undefined> {
  const [inserted] = await tx.insert(requirementDrafts).values(row).returning();
  return inserted;
}

export async function updateDraft(
  tx: TenantTransaction,
  draft: StoredDraft,
  changes: Partial<typeof requirementDrafts.$inferInsert>,
): Promise<StoredDraft | undefined> {
  const [updated] = await tx
    .update(requirementDrafts)
    .set({ ...changes, rowVersion: draft.rowVersion + 1, updatedAt: new Date() })
    .where(eq(requirementDrafts.id, draft.id))
    .returning();
  return updated;
}

export async function deleteDraft(tx: TenantTransaction, id: string): Promise<void> {
  await tx.delete(requirementDrafts).where(eq(requirementDrafts.id, id));
}

export async function systemByCode(
  tx: TenantTransaction,
  projectId: string,
  systemCode: string,
): Promise<StoredSystem | undefined> {
  const [row] = await tx
    .select()
    .from(requirementSystems)
    .where(
      and(
        eq(requirementSystems.projectId, projectId),
        eq(requirementSystems.systemCode, systemCode),
      ),
    );
  return row;
}

export async function insertSystem(
  tx: TenantTransaction,
  row: typeof requirementSystems.$inferInsert,
): Promise<StoredSystem | undefined> {
  const [inserted] = await tx.insert(requirementSystems).values(row).returning();
  return inserted;
}

/** The latest revision this company issued under the code, whether or not a draft is open. */
export async function latestOwnRevision(
  tx: TenantTransaction,
  projectId: string,
  ownerOrgId: string,
  systemCode: string,
): Promise<StoredRevision | undefined> {
  const [row] = await tx
    .select({ revision: requirementRevisions })
    .from(requirementRevisions)
    .innerJoin(requirementSystems, eq(requirementSystems.id, requirementRevisions.systemId))
    .where(
      and(
        eq(requirementSystems.projectId, projectId),
        eq(requirementSystems.ownerOrgId, ownerOrgId),
        eq(requirementSystems.systemCode, systemCode),
      ),
    )
    .orderBy(desc(requirementRevisions.revisionNo))
    .limit(1);
  return row?.revision;
}

/** Each system with its latest revision. */
export async function issuedSystems(tx: TenantTransaction, projectId: string) {
  return tx
    .selectDistinctOn([requirementSystems.systemCode], {
      system: requirementSystems,
      revision: requirementRevisions,
    })
    .from(requirementSystems)
    .innerJoin(requirementRevisions, eq(requirementRevisions.systemId, requirementSystems.id))
    .where(eq(requirementSystems.projectId, projectId))
    .orderBy(asc(requirementSystems.systemCode), desc(requirementRevisions.revisionNo));
}

export async function revisionsOf(
  tx: TenantTransaction,
  projectId: string,
  systemId: string,
): Promise<{ system: StoredSystem; revision: StoredRevision }[]> {
  return tx
    .select({ system: requirementSystems, revision: requirementRevisions })
    .from(requirementSystems)
    .innerJoin(requirementRevisions, eq(requirementRevisions.systemId, requirementSystems.id))
    .where(and(eq(requirementSystems.projectId, projectId), eq(requirementSystems.id, systemId)))
    .orderBy(asc(requirementRevisions.revisionNo));
}

type ChildRow = { clause: string; kind: RequirementClause['kind'] } & Record<string, unknown>;

/** The columns a clause of this kind fills; the others stay empty. */
function clauseColumns(row: RequirementClause) {
  const { text, ...rest } = row;
  return { ...rest, textEn: text.en, textAr: text.ar };
}

export async function insertRevision(
  tx: TenantTransaction,
  revision: typeof requirementRevisions.$inferInsert,
  body: RequirementBody,
): Promise<StoredRevision | undefined> {
  const [inserted] = await tx.insert(requirementRevisions).values(revision).returning();
  if (inserted === undefined) return undefined;
  const { tenantId, projectId, ownerOrgId, id: revisionId } = inserted;
  const child = { tenantId, projectId, ownerOrgId, revisionId };
  if (body.clauses.length > 0) {
    await tx
      .insert(requirementClauses)
      .values(body.clauses.map((row, position) => ({ ...child, position, ...clauseColumns(row) })));
  }
  if (body.makers.length > 0) {
    await tx.insert(requirementMakers).values(
      body.makers.map(({ name, origin, note }, position) => ({
        ...child,
        position,
        makerName: name,
        makerKey: makerKey(name),
        origin,
        note,
      })),
    );
  }
  if (body.certificates.length > 0) {
    await tx.insert(requirementCertificates).values(
      body.certificates.map(({ kind, label }, position) => ({
        ...child,
        position,
        kind: kind satisfies CertificateKind,
        labelEn: label.en,
        labelAr: label.ar,
      })),
    );
  }
  return inserted;
}

function clauseOf(row: typeof requirementClauses.$inferSelect): ChildRow {
  const base = {
    clause: row.clause,
    text: { en: row.textEn, ar: row.textAr },
    mandatory: row.mandatory,
    kind: row.kind,
  };
  const own: Record<string, unknown> = {
    value: row.value,
    min: row.min,
    max: row.max,
    unit: row.unit,
    options: row.options,
    standards: row.standards,
    match: row.match,
    expected: row.expected,
  };
  return {
    ...base,
    ...Object.fromEntries(Object.entries(own).filter(([, value]) => value !== null)),
  };
}

/** The stored rows of one revision, as the body they were issued from. */
export async function bodyOf(
  tx: TenantTransaction,
  revision: StoredRevision,
): Promise<RequirementBody> {
  const clauses = await tx
    .select()
    .from(requirementClauses)
    .where(eq(requirementClauses.revisionId, revision.id))
    .orderBy(asc(requirementClauses.position));
  const makers = await tx
    .select()
    .from(requirementMakers)
    .where(eq(requirementMakers.revisionId, revision.id))
    .orderBy(asc(requirementMakers.position));
  const certificates = await tx
    .select()
    .from(requirementCertificates)
    .where(eq(requirementCertificates.revisionId, revision.id))
    .orderBy(asc(requirementCertificates.position));
  return {
    orEqual: revision.orEqual,
    // The database holds exactly the columns of the kind (requirement_clauses_kind_whole).
    clauses: clauses.map((row) => clauseOf(row) as RequirementClause),
    makers: makers.map((row) => ({ name: row.makerName, origin: row.origin, note: row.note })),
    certificates: certificates.map((row) => ({
      kind: row.kind,
      label: { en: row.labelEn, ar: row.labelAr },
    })),
  };
}

/** What consultants accepted as equals for a system, newest first. */
/** The submittal behind an equal is named only when row security shows it to the caller. */
export async function acceptedEqualsOf(tx: TenantTransaction, projectId: string, systemId: string) {
  return tx
    .select({
      id: acceptedEquals.id,
      maker: acceptedEquals.maker,
      model: acceptedEquals.model,
      submittalRevisionId: submittalRevisions.id,
      acceptedAt: acceptedEquals.acceptedAt,
    })
    .from(acceptedEquals)
    .leftJoin(submittalRevisions, eq(submittalRevisions.id, acceptedEquals.submittalRevisionId))
    .where(and(eq(acceptedEquals.projectId, projectId), eq(acceptedEquals.systemId, systemId)))
    .orderBy(desc(acceptedEquals.acceptedAt), asc(acceptedEquals.id));
}
