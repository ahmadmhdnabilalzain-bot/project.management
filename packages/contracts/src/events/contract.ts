import type { z } from 'zod';

/** Event type with its version suffix, for example `workflow.closed.v1` (ADR-0013 D1). */
export const EVENT_TYPE_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+\.v[1-9][0-9]*$/;
export const AGGREGATE_TYPE_PATTERN = /^[a-z][a-z0-9_]*$/;

/**
 * The contract of one event type: its name, the aggregate it belongs to and the
 * strict zod schema of its payload (ADR-0013 D6). Payloads are thin: identifiers,
 * enums, codes, versions and dates only, each field annotated S0 or S1.
 */
export interface EventContract<TPayload extends z.ZodObject = z.ZodObject> {
  readonly type: string;
  readonly aggregateType: string;
  readonly payload: TPayload;
}

export function defineEventContract<TPayload extends z.ZodObject>(
  contract: EventContract<TPayload>,
): EventContract<TPayload> {
  if (!EVENT_TYPE_PATTERN.test(contract.type)) {
    throw new Error(`Event type "${contract.type}" must look like "module.name.v1".`);
  }
  if (!AGGREGATE_TYPE_PATTERN.test(contract.aggregateType)) {
    throw new Error(`Aggregate type "${contract.aggregateType}" must be lowercase snake case.`);
  }
  return contract;
}
