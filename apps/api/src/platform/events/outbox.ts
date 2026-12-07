import { randomUUID } from 'node:crypto';
import { EVENT_CONTRACTS, type EventContract } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import type { z } from 'zod';
import { getRequestContext } from '../context/request-context.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { type Clock, systemClock } from './clock.js';
import {
  assertConEventCarriesNoMoney,
  EVENT_SCOPE_CLASSES,
  type EventScopeClass,
} from './consumers/event-scope.js';
import { EVENT_ERROR_CODES, EventError } from './errors.js';
import { outboxEvent } from './outbox.schema.js';

export type EventActor =
  | { readonly type: 'user' | 'organisation' | 'device'; readonly id: string }
  | { readonly type: 'system'; readonly id?: null };

/** What a producer says about one event; everything else is derived or validated. */
export interface EmitInput<TContract extends EventContract> {
  /** The aggregate's id (a UUID, never a display number). */
  readonly aggregateId: string;
  /**
   * The aggregate's event counter, incremented once per emitting transaction on the
   * aggregate row, so two changes to one aggregate serialise on its row lock (ADR-0013 D3).
   * One change cannot emit two events of the same type for the same aggregate.
   */
  readonly aggregateVersion: number;
  readonly payload: z.input<TContract['payload']>;
  readonly actor: EventActor;
  readonly projectId?: string | null;
  /** Id of the event or request that caused this event; defaults to none. */
  readonly causationId?: string | null;
  readonly rulePackVersion?: string | null;
  /** W3C trace context of the producing span, when a tracer is active. */
  readonly traceparent?: string | null;
  readonly tracestate?: string | null;
  readonly occurredAt?: Date;
}

export interface OutboxOptions {
  readonly contracts?: readonly EventContract[];
  readonly clock?: Clock;
  /** The class of each event type, for the CON money guard. Defaults to `EVENT_SCOPE_CLASSES`. */
  readonly eventScopes?: Readonly<Record<string, EventScopeClass>>;
}

/**
 * The producer side of the transactional outbox (ADR-0013 D1, D6). `emit` inserts
 * one outbox row in the caller's transaction, so the event exists if and only if
 * the business change commits. It never talks to Valkey.
 *
 * It refuses to run outside a tenant transaction, refuses an event type that is
 * not in the contract registry, refuses a CON-class event whose contract carries
 * money (ADR-0005 R9), and validates the payload against its strict zod
 * contract before the insert.
 */
export class Outbox {
  private readonly contracts: readonly EventContract[];
  private readonly clock: Clock;
  private readonly eventScopes: Readonly<Record<string, EventScopeClass>>;

  constructor(options: OutboxOptions = {}) {
    this.contracts = options.contracts ?? EVENT_CONTRACTS;
    this.clock = options.clock ?? systemClock;
    this.eventScopes = options.eventScopes ?? EVENT_SCOPE_CLASSES;
  }

  /** Returns the new event's id. */
  async emit<TContract extends EventContract>(
    tx: TenantTransaction,
    contract: TContract,
    input: EmitInput<TContract>,
  ): Promise<string> {
    if (!this.contracts.includes(contract)) {
      throw new EventError(EVENT_ERROR_CODES.eventTypeUnregistered);
    }
    assertConEventCarriesNoMoney(contract, this.eventScopes);
    const tenantId = await boundTenantId(tx);
    const parsed = contract.payload.safeParse(input.payload);
    if (!parsed.success) {
      throw new EventError(EVENT_ERROR_CODES.eventContractInvalid, { cause: parsed.error });
    }
    const eventId = randomUUID();
    await tx.insert(outboxEvent).values({
      id: eventId,
      tenantId,
      projectId: input.projectId ?? null,
      eventType: contract.type,
      aggregateType: contract.aggregateType,
      aggregateId: input.aggregateId,
      aggregateVersion: input.aggregateVersion,
      payload: parsed.data,
      actorType: input.actor.type,
      actorId: input.actor.id ?? null,
      occurredAt: input.occurredAt ?? this.clock.now(),
      correlationId: getRequestContext()?.requestId ?? randomUUID(),
      causationId: input.causationId ?? null,
      traceparent: input.traceparent ?? null,
      tracestate: input.tracestate ?? null,
      rulePackVersion: input.rulePackVersion ?? null,
    });
    return eventId;
  }
}

/**
 * The tenant this transaction is bound to. Both the request context and the
 * database setting must agree: the setting only survives inside a transaction that
 * `withTenant` opened (it is transaction-local), so its presence proves the caller
 * is in one. Row-level security then refuses a row for any other tenant.
 */
async function boundTenantId(tx: TenantTransaction): Promise<string> {
  const contextTenant = getRequestContext()?.tenantId;
  const result = await tx.execute<{ tenant: string | null }>(
    sql`select nullif(current_setting('app.tenant_id', true), '') as tenant`,
  );
  const databaseTenant = result.rows[0]?.tenant ?? null;
  if (contextTenant?.toLowerCase() !== databaseTenant?.toLowerCase() || databaseTenant === null) {
    throw new EventError(EVENT_ERROR_CODES.outboxOutsideTenantTransaction);
  }
  return databaseTenant;
}
