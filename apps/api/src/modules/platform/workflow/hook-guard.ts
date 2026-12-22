import { AsyncLocalStorage } from 'node:async_hooks';
import { WorkflowUsageError } from './domain/errors.js';

const inHook = new AsyncLocalStorage<true>();

/** Runs a record hook, marking everything it calls as inside it. */
export const asRecordHook = <T>(hook: () => Promise<T>): Promise<T> => inHook.run(true, hook);

/**
 * Refuses an engine write made from a record hook. A second transition inside the first would tell
 * the module about steps out of order, or about the same step twice (ADR-0014 D1).
 */
export function assertOutsideHook(): void {
  if (inHook.getStore() === true) {
    throw new WorkflowUsageError('A record hook may not call the engine.');
  }
}
