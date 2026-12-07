import type { EventContract } from './contract.js';
import { workflowClosedV1 } from './workflow/workflow-closed.v1.js';

export * from './canonical-json.js';
export * from './contract-rules.js';
export * from './contract.js';
export * from './envelope.js';
export { workflowClosedV1 } from './workflow/workflow-closed.v1.js';

/**
 * Every event contract, by type. The producer helper refuses a type that is not
 * listed here (ADR-0013 D6); `contract-rules.test.ts` walks this list.
 */
export const EVENT_CONTRACTS: readonly EventContract[] = [workflowClosedV1];

export function findEventContract(type: string): EventContract | undefined {
  return EVENT_CONTRACTS.find((contract) => contract.type === type);
}
