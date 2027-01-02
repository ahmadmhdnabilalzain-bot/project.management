/**
 * Sending a draft for review: the client and the consultants of the main contract are given the
 * bill, its prices are frozen, and the chain starts or opens its next round, in one transaction.
 */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import type { WorkflowEngineService } from '../../platform/workflow/workflow-engine.service.js';
import type { BoqCaller } from '../boq.access.js';
import { type BoqAudit, noteBill } from '../boq.audit.js';
import {
  boqCommentsOpen,
  boqEmpty,
  boqNoReview,
  boqNoReviewer,
  boqRevisionNotDraft,
} from '../boq.errors.js';
import * as bills from '../boq.repository.js';
import type { BoqService } from '../boq.service.js';
import { BOQ_RECORD_TYPE } from '../persistence/schema.js';
import { BOQ_CHAIN_TEMPLATE, CONSULTANT_STEP, EMPLOYER_STEP, ensureBoqChain } from './boq-chain.js';
import * as review from './boq-review.repository.js';

export interface BoqSubmitDependencies {
  readonly bills: BoqService;
  readonly engine: Pick<WorkflowEngineService, 'get' | 'submit' | 'resubmit'>;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly audit: BoqAudit;
}

type Round = Omit<Parameters<WorkflowEngineService['resubmit']>[1], 'instanceId'>;

export class BoqSubmitService {
  constructor(private readonly deps: BoqSubmitDependencies) {}

  async submit(tx: TenantTransaction, caller: BoqCaller, billId: string): Promise<void> {
    const { bill, revision } = await this.deps.bills.read(tx, caller, billId, 'boq:submit', {
      lock: true,
    });
    if (revision.status !== 'draft') throw boqRevisionNotDraft();
    if ((await bills.endOfBill(tx, revision.id)).items === 0) throw boqEmpty();
    const parties =
      bill.contractId === null ? undefined : await review.reviewParties(tx, bill.contractId);
    if (parties === undefined) throw boqNoReview();
    const [consultantOrg] = parties.engineers;
    const [employerOrg] = parties.employers;
    if (consultantOrg === undefined || employerOrg === undefined) throw boqNoReviewer();
    if (await review.hasOpenComments(tx, billId)) throw boqCommentsOpen();

    const { userId, orgId: organisationId, tenantId } = caller.principal;
    const holders = await review.holdersOf(tx, billId);
    for (const orgId of new Set([...parties.employers, ...parties.engineers])) {
      if (holders.has(orgId)) continue;
      await this.deps.grants.grant(
        tx,
        { userId },
        { recordType: BOQ_RECORD_TYPE, recordId: billId, orgId, grantRole: 'copy' },
      );
    }
    await review.freezePrices(tx, bill, revision);
    const instanceId = await this.startRound(tx, tenantId, billId, {
      actor: { userId, organisationId, participantId: caller.participantId },
      factsPublic: { billId, revisionId: revision.id, consultantOrg, employerOrg },
      // Added here so that no chain a tenant publishes lets one person take both steps.
      extraConstraints: [
        { stepKey: CONSULTANT_STEP, actorNot: ['instance.submitter'] },
        {
          stepKey: EMPLOYER_STEP,
          actorNot: ['instance.submitter', `step:${CONSULTANT_STEP}.actor`],
        },
      ],
    });
    await review.markSubmitted(tx, revision.id, instanceId);
    await noteBill(this.deps.audit, tx, caller, 'boq.submitted', billId, {
      revisionId: revision.id,
    });
  }

  /** The first submit starts an instance; after a return the same one opens its next cycle. */
  private async startRound(
    tx: TenantTransaction,
    tenantId: string,
    billId: string,
    round: Round,
  ): Promise<string> {
    const previous = await bills.lastInstanceOf(tx, billId);
    if (previous !== null) {
      const { state } = await this.deps.engine.get(tx, previous);
      if (state.status === 'awaiting_resubmission') {
        await this.deps.engine.resubmit(tx, { ...round, instanceId: state.id });
        return state.id;
      }
    }
    await ensureBoqChain(tx, tenantId);
    const snapshot = await this.deps.engine.submit(tx, {
      ...round,
      record: { type: BOQ_RECORD_TYPE, id: billId },
      templateKey: BOQ_CHAIN_TEMPLATE,
      ...(previous === null ? {} : { previousInstanceId: previous }),
    });
    return snapshot.state.id;
  }
}
