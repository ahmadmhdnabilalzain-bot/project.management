import { and, asc, eq, isNull } from 'drizzle-orm';
import {
  organisations,
  participants,
  tenderInvitations,
  tenderParty,
  tenders,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Invitation } from './invitation.model.js';

const columns = {
  id: tenderInvitations.id,
  bidderOrgId: tenderInvitations.bidderOrgId,
  nameEn: organisations.legalNameEn,
  nameAr: organisations.legalNameAr,
  status: tenderInvitations.status,
  invitedAt: tenderInvitations.invitedAt,
};

/** The only code that reads or writes `tender_invitations`. The database shows members only. */
export class InvitationRepository {
  /** Holds the tender's row until the transaction ends, so that a write cannot cross an issue. */
  async lockTender(tx: TenantTransaction, tenderId: string): Promise<void> {
    await tx.select({ id: tenders.id }).from(tenders).where(eq(tenders.id, tenderId)).for('update');
  }

  async list(tx: TenantTransaction, tenderId: string): Promise<readonly Invitation[]> {
    return this.select(tx)
      .where(eq(tenderInvitations.tenderId, tenderId))
      .orderBy(asc(tenderInvitations.invitedAt), asc(tenderInvitations.id));
  }

  async find(tx: TenantTransaction, id: string): Promise<Invitation | undefined> {
    const [row] = await this.select(tx).where(eq(tenderInvitations.id, id));
    return row;
  }

  /**
   * Whether the company exists and is no party to the tender: neither its employer, its runner nor
   * anyone who will judge the bids may also bid.
   */
  async isInvitable(tx: TenantTransaction, tenderId: string, orgId: string): Promise<boolean> {
    const live = await tx
      .select({ id: organisations.id })
      .from(organisations)
      .where(and(eq(organisations.id, orgId), isNull(organisations.deletedAt)));
    if (live.length === 0) return false;
    const onTender = await tx
      .select({ id: participants.id })
      .from(tenderParty)
      .innerJoin(
        participants,
        and(
          eq(participants.tenantId, tenderParty.tenantId),
          eq(participants.id, tenderParty.participantId),
        ),
      )
      .where(and(eq(tenderParty.tenderId, tenderId), eq(participants.organisationId, orgId)));
    return onTender.length === 0;
  }

  /** The new id, or `undefined` when the company is already invited. */
  async insert(
    tx: TenantTransaction,
    row: typeof tenderInvitations.$inferInsert,
  ): Promise<string | undefined> {
    const [created] = await tx
      .insert(tenderInvitations)
      .values(row)
      .onConflictDoNothing()
      .returning({ id: tenderInvitations.id });
    return created?.id;
  }

  /** Whether the tender held this invitation. */
  async remove(tx: TenantTransaction, tenderId: string, id: string): Promise<boolean> {
    const removed = await tx
      .delete(tenderInvitations)
      .where(and(eq(tenderInvitations.tenderId, tenderId), eq(tenderInvitations.id, id)))
      .returning({ id: tenderInvitations.id });
    return removed.length > 0;
  }

  private select(tx: TenantTransaction) {
    return tx
      .select(columns)
      .from(tenderInvitations)
      .innerJoin(
        organisations,
        and(
          eq(organisations.tenantId, tenderInvitations.tenantId),
          eq(organisations.id, tenderInvitations.bidderOrgId),
        ),
      );
  }
}
