import type { ConsumerDefinition } from './consumers/define-consumer.js';

/**
 * Every consumer of the application. The relay and the worker both build from this list, so they
 * cannot disagree about who receives an event. A module adds its consumer here.
 *
 * While the list is empty the relay marks every event published with no receiver (ADR-0013 D2).
 */
export const REGISTERED_CONSUMERS: readonly ConsumerDefinition[] = [];
