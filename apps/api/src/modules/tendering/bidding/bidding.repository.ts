import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import {
  memberships,
  organisationMemberRoles,
  tenderInvitations,
  tenderIssues,
  tenders,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { MAX_BOQ_ITEMS } from '../package/package.contract.js';
import { PackageRepository } from '../package/package.repository.js';

export interface InvitationAnswer extends Record<string, unknown> {
  readonly id: string;
  readonly status: string;
  readonly respondedAt: string | Date | null;
  readonly outcome: 'answered' | 'unchanged' | 'already' | 'late';
}

export interface MyInvitation extends Record<string, unknown> {
  readonly invitationId: string;
  readonly tenderId: string;
  readonly projectId: string;
  readonly ref: string;
  readonly titleEn: string | null;
  readonly titleAr: string | null;
  readonly bidDeadline: string | Date;
  readonly status: string;
}

/**
 * An invited company's reads. Both run where the database decides what is the company's: one
 * tender under `withBidderScope`, the list through `bidder_invitations()` with the company bound.
 * Every column is named, because `pm_bidder` is granted columns and not whole tables.
 */
export class BiddingRepository {
  constructor(private readonly packages = new PackageRepository()) {}

  /** Under `withBidderScope`: the company's own invitation to the tender of the scope. */
  async answer(
    tx: TenantTransaction,
    answer: 'acknowledged' | 'declined',
  ): Promise<InvitationAnswer | undefined> {
    const { rows } = await tx.execute<InvitationAnswer>(sql`
      select invitation_id as "id", answer as "status", answered_at as "respondedAt", outcome
        from answer_bidder_invitation(${answer})`);
    return rows[0];
  }

  /** As `pm_bidder`: the company's own invitation lapsed when the tender closed. */
  async invitationLapsed(tx: TenantTransaction): Promise<boolean> {
    const { rows } = await tx.execute<{ lapsed: boolean }>(
      sql`select bidder_invitation_lapsed() as lapsed`,
    );
    return rows[0]?.lapsed === true;
  }

  /**
   * As the application, not as `pm_bidder`, which reads no membership. A seat that was suspended or
   * removed decides nothing for the company.
   */
  async isCompanyAdministrator(
    tx: TenantTransaction,
    userId: string,
    organisationId: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .innerJoin(organisationMemberRoles, eq(organisationMemberRoles.membershipId, memberships.id))
      .where(
        and(
          eq(memberships.userId, userId),
          eq(memberships.organisationId, organisationId),
          eq(memberships.status, 'active'),
          isNull(memberships.deletedAt),
          eq(organisationMemberRoles.roleKey, 'organisation_admin'),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async invitations(tx: TenantTransaction): Promise<readonly MyInvitation[]> {
    const result = await tx.execute<MyInvitation>(sql`
      select invitation_id as "invitationId", tender_id as "tenderId", project_id as "projectId",
             ref, title_en as "titleEn", title_ar as "titleAr", bid_deadline as "bidDeadline", status
        from public.bidder_invitations()`);
    return result.rows;
  }

  /** The tender and its package, or null when row security gives the company no such tender. */
  async tender(tx: TenantTransaction, tenderId: string) {
    const [tender] = await tx
      .select({
        id: tenders.id,
        ref: tenders.ref,
        titleEn: tenders.titleEn,
        titleAr: tenders.titleAr,
        scopeLabel: tenders.scopeLabel,
        contractForm: tenders.contractForm,
        issuedAt: tenders.issuedAt,
        envelopeMode: tenders.envelopeMode,
        evaluationMethod: tenders.evaluationMethod,
        weightTechnicalPct: tenders.weightTechnicalPct,
        weightCommercialPct: tenders.weightCommercialPct,
        clarificationDeadline: tenders.clarificationDeadline,
        bidDeadline: tenders.bidDeadline,
        bidValidityDays: tenders.bidValidityDays,
        bidSecurityRequired: tenders.bidSecurityRequired,
        bidSecurityPct: tenders.bidSecurityPct,
        bidSecurityValidityDays: tenders.bidSecurityValidityDays,
        acknowledgementRequired: tenders.acknowledgementRequired,
      })
      .from(tenders)
      .where(eq(tenders.id, tenderId));
    if (tender === undefined) return null;
    const [invitation] = await tx
      .select({
        id: tenderInvitations.id,
        status: tenderInvitations.status,
        invitedAt: tenderInvitations.invitedAt,
      })
      .from(tenderInvitations)
      .where(eq(tenderInvitations.tenderId, tenderId));
    if (invitation === undefined) return null;
    const issues = await tx
      .select({ issueNo: tenderIssues.issueNo, issuedAt: tenderIssues.issuedAt })
      .from(tenderIssues)
      .where(eq(tenderIssues.tenderId, tenderId))
      .orderBy(asc(tenderIssues.issueNo));
    return {
      tender,
      invitation,
      issues,
      criteria: await this.packages.criteria(tx, tenderId),
      boqItems: await this.packages.boqItems(tx, tenderId, { limit: MAX_BOQ_ITEMS }),
    };
  }
}
