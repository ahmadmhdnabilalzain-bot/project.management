import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import { type BidderScope, leaveBidderRole } from '../../../platform/database/scope-transaction.js';
import {
  bidDeadlinePassed,
  invitationAlreadyAnswered,
  onlyCompanyAdministrator,
  tenderNotFound,
} from '../tendering.errors.js';
import type { BiddingRepository, InvitationAnswer } from './bidding.repository.js';

/**
 * A company's acknowledgement or refusal, given by its administrator: it binds the company, and a
 * refusal is final. The database decides whose invitation it is and whether it is still open to an
 * answer; this checks who is answering and records it in the audit chain. One transaction, so a
 * refusal here leaves the invitation as it was.
 */
export class InvitationAnswerService {
  constructor(
    private readonly database: Database,
    private readonly repository: BiddingRepository,
    private readonly audit: AuditWriter,
  ) {}

  async answer(
    scope: BidderScope,
    userId: string,
    word: 'acknowledged' | 'declined',
  ): Promise<InvitationAnswer> {
    return this.database.withBidderScope(scope, async (tx) => {
      const answer = await this.repository.answer(tx, word);
      // A company that never answered is told the deadline passed, before and after the closing.
      if (answer === undefined && !(await this.repository.invitationLapsed(tx))) {
        throw tenderNotFound();
      }
      // `pm_bidder` reads no membership and writes no audit event.
      await leaveBidderRole(tx);
      if (!(await this.repository.isCompanyAdministrator(tx, userId, scope.partyOrgId))) {
        throw onlyCompanyAdministrator();
      }
      if (answer === undefined || answer.outcome === 'late') throw bidDeadlinePassed();
      if (answer.outcome === 'already') throw invitationAlreadyAnswered();
      if (answer.outcome === 'answered') {
        await this.audit.record(tx, {
          actorType: 'user',
          actorId: userId,
          action: `tender.invitation_${word}`,
          recordType: 'tender_invitation',
          recordId: answer.id,
          after: { tenderId: scope.tenderId, partyOrgId: scope.partyOrgId },
        });
      }
      return answer;
    });
  }
}
