import type { EventContract, EventEnvelope } from '@pm/contracts';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import type { EmitInput } from '../outbox.js';

/** The verified, contract-checked event a handler receives. */
export interface ConsumedEvent {
  /** The envelope with its signature already checked. `tenantId` is the tenant the wrapper bound. */
  readonly envelope: EventEnvelope;
  /** The payload, parsed by the registered contract. */
  readonly payload: Record<string, unknown>;
}

export interface HandlerContext {
  /** The consumer's own transaction, tenant bound. It also holds the inbox row. */
  readonly tx: TenantTransaction;
  readonly event: ConsumedEvent;
  /**
   * Emits a follow-up event in this transaction with `causationId` set to the
   * consumed event's id. A handler that must call the network emits an event, and a
   * second consumer makes the call (Standards section 8).
   */
  readonly emit: <TContract extends EventContract>(
    contract: TContract,
    input: Omit<EmitInput<TContract>, 'causationId'>,
  ) => Promise<string>;
}

/** A handler returns nothing, so BullMQ stores no return value (ADR-0013 D5). */
export type ConsumerHandler = (context: HandlerContext) => Promise<void>;
