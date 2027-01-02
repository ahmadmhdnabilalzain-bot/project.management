import type { SaveOffer } from '@pm/contracts';
import { and, asc, desc, eq, lt, ne } from 'drizzle-orm';
import {
  acceptedEquals,
  submittalComparisonSnapshots,
  submittalOfferCertificates,
  submittalOffers,
  submittalOfferValues,
  submittalRevisions,
} from '../../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';

export type StoredOffer = typeof submittalOffers.$inferSelect;
export type StoredSnapshot = typeof submittalComparisonSnapshots.$inferSelect;

export interface OfferOfRevision {
  readonly stored: StoredOffer;
  /** The offer as the contract words it. */
  readonly offer: SaveOffer;
}

interface RevisionScope {
  readonly tenantId: string;
  readonly projectId: string;
  readonly submittalRevisionId: string;
}

export async function offerOfRevision(
  tx: TenantTransaction,
  revisionId: string,
): Promise<OfferOfRevision | null> {
  const [stored] = await tx
    .select()
    .from(submittalOffers)
    .where(eq(submittalOffers.submittalRevisionId, revisionId));
  if (stored === undefined) return null;
  const values = await tx
    .select()
    .from(submittalOfferValues)
    .where(eq(submittalOfferValues.submittalRevisionId, revisionId))
    .orderBy(asc(submittalOfferValues.position));
  const certificates = await tx
    .select()
    .from(submittalOfferCertificates)
    .where(eq(submittalOfferCertificates.submittalRevisionId, revisionId))
    .orderBy(asc(submittalOfferCertificates.position));
  const { systemId, maker, model, origin, supplierName } = stored;
  return {
    stored,
    offer: {
      systemId,
      maker,
      model,
      origin,
      supplierName,
      values: values.map((row) => ({
        clause: row.clause,
        ...(row.number === null ? {} : { number: row.number }),
        ...(row.unit === null ? {} : { unit: row.unit }),
        ...(row.text === null ? {} : { text: row.text }),
        ...(row.yes === null ? {} : { yes: row.yes }),
        ...(row.standards === null ? {} : { standards: row.standards }),
        ...(row.page === null ? {} : { page: row.page }),
        ...(row.claimsEquivalence ? { claimsEquivalence: true } : {}),
      })),
      certificates: certificates.map(({ kind, number, expiresOn }) => ({
        kind,
        number,
        expiresOn,
      })),
    },
  };
}

/** The offer of a draft, whole: what was there goes. The database refuses it after the submit. */
export async function replaceOffer(
  tx: TenantTransaction,
  scope: RevisionScope,
  { values, certificates, ...offer }: SaveOffer,
): Promise<void> {
  const ofRevision = scope.submittalRevisionId;
  await tx
    .delete(submittalOfferValues)
    .where(eq(submittalOfferValues.submittalRevisionId, ofRevision));
  await tx
    .delete(submittalOfferCertificates)
    .where(eq(submittalOfferCertificates.submittalRevisionId, ofRevision));
  await tx.delete(submittalOffers).where(eq(submittalOffers.submittalRevisionId, ofRevision));
  await tx.insert(submittalOffers).values({ ...scope, ...offer });
  if (values.length > 0) {
    await tx
      .insert(submittalOfferValues)
      .values(values.map((row, position) => ({ ...scope, ...row, position })));
  }
  if (certificates.length > 0) {
    await tx
      .insert(submittalOfferCertificates)
      .values(certificates.map((row, position) => ({ ...scope, ...row, position })));
  }
}

export async function pinRequirements(
  tx: TenantTransaction,
  revisionId: string,
  requirementRevisionId: string,
): Promise<void> {
  await tx
    .update(submittalOffers)
    .set({ requirementRevisionId })
    .where(eq(submittalOffers.submittalRevisionId, revisionId));
}

/** The offer of the round before that had one, as far as the caller holds it. */
export async function earlierOfferRevision(
  tx: TenantTransaction,
  submittalId: string,
  revisionNo: number,
  systemId: string,
): Promise<string | null> {
  const [row] = await tx
    .select({ id: submittalRevisions.id })
    .from(submittalRevisions)
    .innerJoin(submittalOffers, eq(submittalOffers.submittalRevisionId, submittalRevisions.id))
    .where(
      and(
        eq(submittalRevisions.submittalId, submittalId),
        lt(submittalRevisions.revisionNo, revisionNo),
        ne(submittalRevisions.state, 'discarded'),
        eq(submittalOffers.systemId, systemId),
      ),
    )
    .orderBy(desc(submittalRevisions.revisionNo))
    .limit(1);
  return row?.id ?? null;
}

/** What the latest decision on the revision recorded. */
export async function snapshotOf(
  tx: TenantTransaction,
  revisionId: string,
): Promise<StoredSnapshot | null> {
  const [row] = await tx
    .select()
    .from(submittalComparisonSnapshots)
    .where(eq(submittalComparisonSnapshots.submittalRevisionId, revisionId))
    .orderBy(desc(submittalComparisonSnapshots.decidedAt))
    .limit(1);
  return row ?? null;
}

export async function keepSnapshot(
  tx: TenantTransaction,
  row: typeof submittalComparisonSnapshots.$inferInsert,
): Promise<void> {
  await tx.insert(submittalComparisonSnapshots).values(row);
}

export async function keepAcceptedEqual(
  tx: TenantTransaction,
  row: typeof acceptedEquals.$inferInsert,
): Promise<void> {
  await tx.insert(acceptedEquals).values(row);
}
