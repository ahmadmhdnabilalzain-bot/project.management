import {
  EVENT_CONTRACTS,
  type EventContract,
  ModuleSwitchError,
  type ModuleSwitches,
  PRODUCT_MODULES,
  type ProductModuleId,
} from '@pm/contracts';
import { createSubscriptionLookup, type SubscriptionLookup } from '../subscriptions.js';
import {
  assertScopeAllowsSubscriptions,
  type ConsumerScope,
  type EventScopeClass,
} from './event-scope.js';
import { recordConsumerName } from './consumer-names.js';
import type { ConsumerHandler } from './handler.js';
import type { OutsideEffectConsumerDefinition } from './outside-effect.js';
import { MAX_DELIVERY_ATTEMPTS } from './retry-policy.js';

/** `module.kebab-name`: unique, stable and lowercase (ADR-0013 D4). It names the queue and the inbox rows. */
export const CONSUMER_NAME_PATTERN =
  /^[a-z][a-z0-9]*(-[a-z0-9]+)*(\.[a-z][a-z0-9]*(-[a-z0-9]+)*)+$/;

const DEFAULT_CONCURRENCY = 8;
const DEFAULT_MAX_ATTEMPTS = MAX_DELIVERY_ATTEMPTS;

/** Who a handler acts as. The allow-list of capabilities belongs to the policy service. */
export type ConsumerRunAs =
  { readonly systemCapability: string } | { readonly originalActor: true };

/** What every consumer declares, whatever it does with an event. */
export interface SubscriberSpec {
  readonly name: string;
  /** The product module that owns the handler; a switched-off one refuses to start the processes. */
  readonly module: ProductModuleId;
  /** Exact event types, no wildcards. */
  readonly subscribes: readonly string[];
  /**
   * `'none'`: the handler is correct for any arrival order (ADR-0013 D5). Per-aggregate
   * ordering is built when the first consumer needs it.
   */
  readonly ordering: 'none';
  readonly runAs: ConsumerRunAs;
  /**
   * Defaults to `'project'`, which cannot subscribe to events about contract-scoped
   * (CON) records: only `'contract_party'` can (ADR-0005 R9). Only a start-up
   * subscription guard today: no party binding or `runAs` party exists yet (see `ConsumerScope`).
   */
  readonly scope?: ConsumerScope;
  /**
   * Event types whose handler runs inside the event's project (`app.project_id`, taken from the
   * signed envelope only), for a handler that reads project-scoped tables. Each must also be in
   * `subscribes`, and an event that names no project then fails. Defaults to none.
   */
  readonly projectBound?: readonly string[];
  /**
   * Event types about a record one company keeps to itself, which has no project (class PRV). The
   * handler runs bound to the tenant and to the company of `actingAs`, and to no project.
   */
  readonly companyOnly?: readonly string[];
  readonly concurrency?: number;
  /** Deliveries per event, 1 to {@link MAX_DELIVERY_ATTEMPTS}: the relay stamps the ceiling on every job. */
  readonly maxAttempts?: number;
}

/** A consumer whose handler works inside the delivery's transaction. */
export interface ConsumerSpec extends SubscriberSpec {
  /**
   * The handler calls code that opens its own transaction while the delivery holds one. The
   * worker then needs a pool those deliveries cannot fill (see `assertPoolFits`).
   */
  readonly needsSecondConnection?: boolean;
  /**
   * What the handler uses and the process supplies only once it has started, such as a deferred
   * database. A worker that would not bind it refuses to start (see `assertBindable`).
   */
  readonly lateBound?: { isBound(): boolean };
  readonly handler: ConsumerHandler;
}

/** A spec with its defaults applied. */
export type SubscriberDefinition = Required<SubscriberSpec>;

export interface TransactionalConsumerDefinition
  extends
    SubscriberDefinition,
    Required<Pick<ConsumerSpec, 'needsSecondConnection' | 'handler'>>,
    Pick<ConsumerSpec, 'lateBound'> {
  readonly kind: 'transactional';
}

export type ConsumerDefinition = TransactionalConsumerDefinition | OutsideEffectConsumerDefinition;

export interface DefineConsumerOptions {
  /** The contract registry subscriptions are checked against. Defaults to every registered contract. */
  readonly contracts?: readonly EventContract[];
  /** The class of each event type, for the CON scope check. Defaults to `EVENT_SCOPE_CLASSES`. */
  readonly eventScopes?: Readonly<Record<string, EventScopeClass>>;
}

/**
 * Declares a consumer. Misdeclaration is a programming error, so it throws at
 * start-up rather than failing later in a queue: a bad name, an unregistered or
 * duplicated subscription, a subscription to a CON event without scope
 * `contract_party`, attempts above the delivery ceiling, or an ordering mode this
 * slice does not build.
 */
export function defineConsumer(
  spec: ConsumerSpec,
  options: DefineConsumerOptions = {},
): TransactionalConsumerDefinition {
  return Object.freeze({
    ...declareSubscriber(spec, options),
    kind: 'transactional',
    needsSecondConnection: spec.needsSecondConnection ?? false,
  });
}

/** Checks what both consumer kinds declare and applies the defaults. */
export function declareSubscriber<TSpec extends SubscriberSpec>(
  spec: TSpec,
  options: DefineConsumerOptions,
): TSpec & SubscriberDefinition {
  const contracts = options.contracts ?? EVENT_CONTRACTS;
  if (!CONSUMER_NAME_PATTERN.test(spec.name)) {
    throw new Error(`Consumer name "${spec.name}" must look like "module.kebab-name".`);
  }
  if (!Object.hasOwn(PRODUCT_MODULES, spec.module)) {
    throw new Error(`Consumer "${spec.name}" declares no known product module.`);
  }
  if (spec.subscribes.length === 0) {
    throw new Error(`Consumer "${spec.name}" subscribes to nothing.`);
  }
  if (new Set(spec.subscribes).size !== spec.subscribes.length) {
    throw new Error(`Consumer "${spec.name}" lists an event type twice.`);
  }
  spec.subscribes.forEach((eventType) => {
    if (!contracts.some((contract) => contract.type === eventType)) {
      throw new Error(
        `Consumer "${spec.name}" subscribes to "${eventType}", which has no registered contract.`,
      );
    }
  });
  const projectBound = spec.projectBound ?? [];
  if (projectBound.some((eventType) => !spec.subscribes.includes(eventType))) {
    throw new Error(
      `Consumer "${spec.name}" has a projectBound event type that it does not subscribe to.`,
    );
  }
  const companyOnly = spec.companyOnly ?? [];
  if (companyOnly.some((eventType) => !spec.subscribes.includes(eventType))) {
    throw new Error(
      `Consumer "${spec.name}" has a companyOnly event type that it does not subscribe to.`,
    );
  }
  if (companyOnly.some((eventType) => projectBound.includes(eventType))) {
    throw new Error(
      `Consumer "${spec.name}" lists an event type as both companyOnly and projectBound.`,
    );
  }
  const ordering: string = spec.ordering;
  if (ordering !== 'none') {
    throw new Error(
      `Consumer "${spec.name}" asks for ordering "${ordering}", which is not built yet (ADR-0013 D5).`,
    );
  }
  const scope = spec.scope ?? 'project';
  assertScopeAllowsSubscriptions(spec.name, scope, spec.subscribes, options.eventScopes);
  const concurrency = spec.concurrency ?? DEFAULT_CONCURRENCY;
  const maxAttempts = spec.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  [concurrency, maxAttempts].forEach((value) => {
    if (!Number.isInteger(value) || value < 1) {
      throw new Error(`Consumer "${spec.name}" needs positive integer concurrency and attempts.`);
    }
  });
  if (maxAttempts > MAX_DELIVERY_ATTEMPTS) {
    throw new Error(
      `Consumer "${spec.name}" asks for ${String(maxAttempts)} attempts; the ceiling is ${String(MAX_DELIVERY_ATTEMPTS)}.`,
    );
  }
  // Only a fully valid declaration becomes a valid metric label (ADR-0018 O8).
  recordConsumerName(spec.name);
  return { ...spec, scope, projectBound, companyOnly, concurrency, maxAttempts };
}

/** A consumer built on a stand-in that this process will not bind would fail on every event. */
export function assertBindable(consumers: readonly ConsumerDefinition[], bound?: unknown): void {
  const unbound = consumers.find(
    (consumer) =>
      consumer.kind === 'transactional' &&
      consumer.lateBound !== undefined &&
      !consumer.lateBound.isBound() &&
      consumer.lateBound !== bound,
  );
  if (unbound !== undefined) {
    throw new Error(
      `Consumer "${unbound.name}" needs a database that this process does not bind for it.`,
    );
  }
}

/**
 * No consumer has a behaviour for "my module is off" yet, so the relay and the worker refuse to
 * start rather than drop or pile up its events (design `module-switch.md`, open question).
 */
export function assertNoWorkForDisabledModules(
  consumers: readonly ConsumerDefinition[],
  switches: ModuleSwitches,
): void {
  const problems = consumers
    .filter((consumer) => !switches.isEnabled(consumer.module))
    .map(
      (consumer) =>
        `"${consumer.module}" cannot be switched off: consumer "${consumer.name}" has no ` +
        'off-behaviour for its events (docs/design/module-switch.md)',
    );
  if (problems.length > 0) {
    throw new ModuleSwitchError(problems);
  }
}

export interface ConsumerRegistry {
  readonly consumers: readonly ConsumerDefinition[];
  readonly subscriptions: SubscriptionLookup;
  find(name: string): ConsumerDefinition | undefined;
}

/**
 * Every consumer of the process, checked for unique names. The relay and the worker
 * both build their subscription lookup from it, so they cannot disagree.
 */
export function createConsumerRegistry(consumers: readonly ConsumerDefinition[]): ConsumerRegistry {
  const names = new Set<string>();
  consumers.forEach((consumer) => {
    if (names.has(consumer.name)) {
      throw new Error(`Consumer "${consumer.name}" is declared twice.`);
    }
    names.add(consumer.name);
  });
  return {
    consumers,
    subscriptions: createSubscriptionLookup(consumers),
    find: (name) => consumers.find((consumer) => consumer.name === name),
  };
}
