import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import { type BidderScope, leaveBidderRole } from '../../../platform/database/scope-transaction.js';
import {
  bidDeadlinePassed,
  invitationAlreadyAnswered,
  tenderNotFound,
} from '../tendering.errors.js';
import type { BiddingRepository, InvitationAnswer } from './bidding.repository.js';

/**
 * A company's acknowledgement or refusal. The database decides whose invitation it is and whether
 * it is still open to an answer; this records the answer in the audit chain, in one transaction.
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
      if (answer === undefined) throw tenderNotFound();
      if (answer.outcome === 'already') throw invitationAlreadyAnswered();
      if (answer.outcome === 'late') throw bidDeadlinePassed();
      if (answer.outcome === 'answered') {
        await leaveBidderRole(tx);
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
