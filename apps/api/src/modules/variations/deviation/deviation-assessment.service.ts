/**
 * The start of an assessment (design variations §5.4): a consultant of the contract states how
 * grave the finding is and what it departs from, the record is numbered, and the chain begins. The
 * database, not this service, says whether the owner must decide.
 */
import type { DeviationDetail, StartDeviationAssessment } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { NumberingService } from '../../../platform/numbering/index.js';
import type { ContractCaller } from '../../contracts/index.js';
import type { WorkflowEngineService } from '../../platform/workflow/workflow-engine.service.js';
import type { VariationRecords } from '../variation.records.js';
import {
  DEVIATION_RECORD_TYPE,
  DEVIATION_TEMPLATE_KEY,
  ensureDeviationChain,
} from './approval-chain.js';
import { deviationBaselineRequired } from './deviation.errors.js';
import * as repository from './deviation.repository.js';
import type { StoredDeviation } from './deviation.repository.js';
import type { DeviationService } from './deviation.service.js';

const SERIES = 'DEV';

export interface DeviationAssessmentDependencies {
  readonly register: Pick<DeviationService, 'lock' | 'detail'>;
  readonly records: VariationRecords;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly numbering: Pick<NumberingService, 'allocateContractNumber'>;
  readonly engine: Pick<WorkflowEngineService, 'submit' | 'systemWithdraw'>;
}

const gravityOf = ({ severity, affectsAuthorityApproval }: StoredDeviation) => ({
  severity,
  affectsAuthorityApproval,
});

export class DeviationAssessmentService {
  constructor(private readonly deps: DeviationAssessmentDependencies) {}

  async start(
    tx: TenantTransaction,
    caller: ContractCaller,
    id: string,
    body: StartDeviationAssessment,
    ifMatch: number,
  ): Promise<DeviationDetail> {
    const row = await this.deps.register.lock(tx, caller, id, 'start_assessment', ifMatch);
    this.deps.moneyGuard.checkAll({ specSectionRef: body.specSectionRef });
    // The raiser's clause stands; the consultant names one only where there is none.
    const specSectionRef = row.specSectionRef ?? body.specSectionRef;
    if (specSectionRef === undefined) throw deviationBaselineRequired();
    // Numbered before the audit entry, as the allocator asks.
    const { formatted: ref } = await this.deps.numbering.allocateContractNumber(tx, {
      projectId: caller.projectId,
      contractId: row.contractId,
      series: SERIES,
    });
    const started = await repository.updateDeviation(tx, id, {
      status: 'under_assessment',
      ref,
      specSectionRef,
      severity: body.severity,
      affectsAuthorityApproval: body.affectsAuthorityApproval,
    });
    // Both statements of gravity stay on record: the assessor may restate what the raiser said.
    await this.deps.records.note(tx, caller, 'deviation.assessment_started', id, {
      before: gravityOf(row),
      after: gravityOf(started),
    });
    const stored = await this.openChain(tx, caller, started);
    return this.deps.register.detail(tx, caller, stored);
  }

  /** The facts of a running chain cannot change, so a new one takes the place of the old. */
  async restartChain(tx: TenantTransaction, caller: ContractCaller, id: string): Promise<void> {
    const row = await repository.findDeviation(tx, id);
    const previousInstanceId = row?.workflowInstanceId;
    if (row === undefined || previousInstanceId == null) {
      throw new Error(`Deviation ${id} is under assessment and has no chain.`);
    }
    await this.deps.engine.systemWithdraw(tx, {
      instanceId: previousInstanceId,
      reasonCode: 'cancelled',
    });
    await this.deps.records.note(tx, caller, 'deviation.chain_restarted', id);
    await this.openChain(tx, caller, row, previousInstanceId);
  }

  private async openChain(
    tx: TenantTransaction,
    { principal, participantId }: ContractCaller,
    row: StoredDeviation,
    previousInstanceId?: string,
  ): Promise<StoredDeviation> {
    await ensureDeviationChain(tx, row.tenantId);
    const snapshot = await this.deps.engine.submit(tx, {
      actor: { userId: principal.userId, organisationId: principal.orgId, participantId },
      record: { type: DEVIATION_RECORD_TYPE, id: row.id },
      templateKey: DEVIATION_TEMPLATE_KEY,
      // Identifiers and yes-or-no facts only: the instance is read by people who see no amount.
      factsPublic: { deviationId: row.id, ownerRequired: row.ownerApprovalRequired === true },
      ...(previousInstanceId === undefined ? {} : { previousInstanceId }),
    });
    return repository.updateDeviation(tx, row.id, { workflowInstanceId: snapshot.state.id });
  }
}
