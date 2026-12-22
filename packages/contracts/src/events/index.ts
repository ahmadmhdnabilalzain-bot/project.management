import type { EventContract } from './contract.js';
import { workflowClosedV1 } from './workflow/workflow-closed.v1.js';
import { workflowReturnedV1 } from './workflow/workflow-returned.v1.js';
import { workflowSlaBreachedV1 } from './workflow/workflow-sla-breached.v1.js';
import { workflowStepDeemedWithheldV1 } from './workflow/workflow-step-deemed-withheld.v1.js';
import { workflowStepDecidedV1 } from './workflow/workflow-step-decided.v1.js';
import { workflowStepOpenedV1 } from './workflow/workflow-step-opened.v1.js';
import { workflowStepReminderDueV1 } from './workflow/workflow-step-reminder-due.v1.js';

export * from './canonical-json.js';
export * from './contract-rules.js';
export * from './contract.js';
export * from './envelope.js';
export { workflowClosedV1 } from './workflow/workflow-closed.v1.js';
export { workflowReturnedV1 } from './workflow/workflow-returned.v1.js';
export { workflowSlaBreachedV1 } from './workflow/workflow-sla-breached.v1.js';
export { workflowStepDeemedWithheldV1 } from './workflow/workflow-step-deemed-withheld.v1.js';
export { workflowStepDecidedV1 } from './workflow/workflow-step-decided.v1.js';
export { workflowStepOpenedV1 } from './workflow/workflow-step-opened.v1.js';
export { workflowStepReminderDueV1 } from './workflow/workflow-step-reminder-due.v1.js';

/**
 * Every event contract, by type. The producer helper refuses a type that is not
 * listed here (ADR-0013 D6); `contract-rules.test.ts` walks this list.
 */
export const EVENT_CONTRACTS: readonly EventContract[] = [
  workflowClosedV1,
  workflowReturnedV1,
  workflowSlaBreachedV1,
  workflowStepDecidedV1,
  workflowStepDeemedWithheldV1,
  workflowStepOpenedV1,
  workflowStepReminderDueV1,
];

export function findEventContract(type: string): EventContract | undefined {
  return EVENT_CONTRACTS.find((contract) => contract.type === type);
}
