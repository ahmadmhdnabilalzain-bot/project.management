import { and, asc, eq, sql } from 'drizzle-orm';
import {
  tenderOpeningConfirmations as confirmations,
  tenderOpenings as openings,
  tenderParty,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { OPENING_KINDS } from '../../../platform/database/schema/tendering/openings.js';

export interface TenderPlace {
  readonly tenantId: string;
  readonly projectId: string;
  readonly tenderId: string;
}

export type OpeningRow = typeof openings.$inferSelect;
export type ConfirmationRow = typeof confirmations.$inferSelect;
type Kind = (typeof OPENING_KINDS)[number];

/** Openings and their confirmations. Row security narrows every read to the caller's tenders. */
export class OpeningRepository {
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
