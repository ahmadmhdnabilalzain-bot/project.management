import { and, asc, eq, sql } from 'drizzle-orm';
import {
  tenderOpeningConfirmations as confirmations,
  tenderOpenings as openings,
  tenderParty,
  tenders,
  type ENVELOPE_KINDS,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { OPENING_KINDS } from '../../../platform/database/schema/tendering/openings.js';
import { MAX_BOQ_ITEMS } from '../package/package.contract.js';
import { PackageRepository } from '../package/package.repository.js';
import type { OpeningBasis } from './opening-rules.js';

export interface TenderPlace {
  readonly tenantId: string;
  readonly projectId: string;
  readonly tenderId: string;
}

export type OpeningRow = typeof openings.$inferSelect;
export type ConfirmationRow = typeof confirmations.$inferSelect;
type Kind = (typeof OPENING_KINDS)[number];

/** What the database answers when the opening may not happen now. */
export type OpeningRefusal =
  'missing' | 'already' | 'not_qualified' | 'too_early' | 'quorum' | 'blocked';
export type WriteOutcome = OpeningRefusal | 'changed' | 'opened';

/** A sealed envelope that counts, with where it belongs. */
export interface SealedRow {
  readonly id: string;
  readonly bidId: string;
  readonly kind: (typeof ENVELOPE_KINDS)[number];
  readonly versionNo: number;
  readonly issueNo: number;
  readonly ciphertext: Buffer;
  readonly wrappedDek: Buffer;
  readonly wrappingKeyId: string;
  readonly sha: string;
}

/** Openings and their confirmations. Row security narrows every read to the caller's tenders. */
export class OpeningRepository {
  constructor(private readonly packages = new PackageRepository()) {}

  async sealedEnvelopes(
    tx: TenantTransaction,
    tenderId: string,
    openingId: string,
  ): Promise<{ outcome: OpeningRefusal } | { outcome: 'ready'; envelopes: SealedRow[] }> {
    const { rows } = await tx.execute<
      Omit<SealedRow, 'id'> & { outcome: OpeningRefusal | 'ready'; id: string | null }
    >(sql`
      select outcome, envelope_id as id, bid_id as "bidId", kind, version_no as "versionNo",
             issue_no as "issueNo", ciphertext, wrapped_dek as "wrappedDek",
             wrapping_key_id as "wrappingKeyId", sha
        from public.sealed_envelopes_for_opening(${tenderId}, ${openingId})`);
    const outcome = rows[0]?.outcome ?? 'missing';
    if (outcome !== 'ready') return { outcome };
    return {
      outcome,
      envelopes: rows.flatMap(({ id, ...row }) => (id === null ? [] : [{ ...row, id }])),
    };
  }

  /** What the opening record is worked out from. */
  async basis(tx: TenantTransaction, tenderId: string): Promise<OpeningBasis> {
    const [tender] = await tx
      .select({
        bidDeadline: tenders.bidDeadline,
        bidSecurityRequired: tenders.bidSecurityRequired,
        bidSecurityValidityDays: tenders.bidSecurityValidityDays,
      })
      .from(tenders)
      .where(eq(tenders.id, tenderId));
    if (tender === undefined) throw new Error('The tender of an opening cannot be read.');
    return {
      ...tender,
      bill: await this.packages.boqItems(tx, tenderId, { limit: MAX_BOQ_ITEMS }),
    };
  }

  async write(
    tx: TenantTransaction,
    tenderId: string,
    openingId: string,
    opened: object,
  ): Promise<WriteOutcome> {
    const { rows } = await tx.execute<{ outcome: WriteOutcome }>(sql`
      select public.write_opened_rows(${tenderId}, ${openingId}, ${JSON.stringify(opened)}::jsonb)
             as outcome`);
    const [row] = rows;
    if (row === undefined) throw new Error('The opening answered nothing.');
    return row.outcome;
  }

  /** Why fewer bids than the tender asks for are enough. Only while the opening waits. */
  async setReason(tx: TenantTransaction, openingId: string, reason: string): Promise<void> {
    await tx
      .update(openings)
      .set({ reason })
      .where(and(eq(openings.id, openingId), eq(openings.status, 'awaiting')));
  }

  /** The new opening, or nothing when this kind was started before. */
  async start(
    tx: TenantTransaction,
    place: TenderPlace,
    opening: { id: string; envelopeKind: Kind; requestedBy: string },
  ): Promise<boolean> {
    // The generated insert would name every column, and the application may write only these.
    const rows = await tx.execute(
      sql`insert into tender_openings (id, tenant_id, project_id, tender_id, envelope_kind, requested_by)
          values (${opening.id}, ${place.tenantId}, ${place.projectId}, ${place.tenderId},
                  ${opening.envelopeKind}, ${opening.requestedBy})
          on conflict (tenant_id, tender_id, envelope_kind) do nothing`,
    );
    return (rows.rowCount ?? 0) > 0;
  }

  async find(
    tx: TenantTransaction,
    tenderId: string,
    by: { id: string } | { envelopeKind: Kind },
  ): Promise<OpeningRow | null> {
    const [row] = await tx
      .select()
      .from(openings)
      .where(
        and(
          eq(openings.tenderId, tenderId),
          'id' in by ? eq(openings.id, by.id) : eq(openings.envelopeKind, by.envelopeKind),
        ),
      );
    return row ?? null;
  }

  confirmations(tx: TenantTransaction, openingId: string): Promise<ConfirmationRow[]> {
    return tx
      .select()
      .from(confirmations)
      .where(eq(confirmations.openingId, openingId))
      .orderBy(asc(confirmations.confirmedAt), asc(confirmations.userId));
  }

  /** The roles the company holds on the tender, in a fixed order. */
  async rolesOf(tx: TenantTransaction, tenderId: string, participantId: string): Promise<string[]> {
    const rows = await tx
      .select({ role: tenderParty.role })
      .from(tenderParty)
      .where(and(eq(tenderParty.tenderId, tenderId), eq(tenderParty.participantId, participantId)))
      .orderBy(asc(tenderParty.role));
    return rows.map((row) => row.role);
  }

  /** Records the person once; a second confirmation changes nothing. */
  async confirm(
    tx: TenantTransaction,
    place: TenderPlace,
    confirmation: { openingId: string; userId: string; participantId: string; role: string },
  ): Promise<boolean> {
    const written = await tx
      .insert(confirmations)
      .values({
        ...place,
        openingId: confirmation.openingId,
        userId: confirmation.userId,
        participantId: confirmation.participantId,
        tenderPartyRole: confirmation.role,
      })
      .onConflictDoNothing()
      .returning({ userId: confirmations.userId });
    return written.length > 0;
  }
}
