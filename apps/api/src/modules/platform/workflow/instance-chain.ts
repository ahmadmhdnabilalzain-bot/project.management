import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { SubmitCommand } from './commands.js';
import { WORKFLOW_RULES, WorkflowRuleError, WorkflowUsageError } from './domain/errors.js';
import type {
  InstanceLink,
  InstanceRepository,
  LoadedInstance,
} from './persistence/instance-repository.js';

/**
 * A record's instances form one chain (ER-9): a new one follows the latest, which is closed, and
 * names it and keeps its template key. Returns that instance, or null for a record's first. Runs under the record lock; the chain indexes catch anything that slips past.
 */
export async function assertFollows(
  tx: TenantTransaction,
  instances: InstanceRepository,
  command: SubmitCommand,
  key: LoadedInstance['key'],
): Promise<InstanceLink | null> {
  const { record, previousInstanceId } = command;
  const chain = await instances.listByRecord(tx, record.type, record.id);
  if (previousInstanceId !== undefined) {
    const named =
      chain.find((link) => link.id === previousInstanceId) ??
      (await instances.findById(tx, previousInstanceId));
    if (named === null) {
      throw new WorkflowRuleError(
        WORKFLOW_RULES.referenceInvalid,
        'The previous instance was not found.',
      );
    }
    if (!('status' in named) || named.status !== 'closed') {
      throw new WorkflowRuleError(
        WORKFLOW_RULES.previousInstanceNotClosed,
        'The previous instance must be a closed instance of this record.',
      );
    }
  }
  if (chain.some((link) => link.status !== 'closed')) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.instanceAlreadyOpen,
      'The record already has an open workflow; resubmit it instead.',
    );
  }
  const followed = new Set(chain.map((link) => link.previousInstanceId));
  const latest = chain.find((link) => !followed.has(link.id));
  if (latest === undefined) {
    return null;
  }
  if (previousInstanceId === undefined) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.previousInstanceRequired,
      'The record has an earlier workflow; name it as the previous instance.',
    );
  }
  if (previousInstanceId !== latest.id) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.previousInstanceAlreadyFollowed,
      'The previous instance already has a successor.',
    );
  }
  if (latest.key.recordClass !== key.recordClass) {
    throw new WorkflowUsageError(
      'A record changed class between revisions: an instance cannot link across table families.',
    );
  }
  // The chain foreign key holds no contract, so a predecessor on another contract is refused here.
  if (latest.key.contractId !== key.contractId) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.previousInstanceContractMismatch,
      'The previous instance belongs to another contract.',
    );
  }
  if (latest.templateKey !== command.templateKey) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.previousInstanceTemplateMismatch,
      'A revision follows the same workflow template as the one before it.',
    );
  }
  return latest;
}
