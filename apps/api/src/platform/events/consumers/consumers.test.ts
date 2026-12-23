import { createModuleSwitches } from '@pm/contracts';
import { workflowClosedV1, type EventEnvelope } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { workflowClosedEnvelope } from '../../../../test/support/event-envelope.js';
import { signEnvelope, type EnvelopeFields } from '../envelope.js';
import { EVENT_ERROR_CODES, EventError } from '../errors.js';
import { EVENT_METRICS, InMemoryEventMetrics } from '../observability/ports.js';
import { InMemoryEventKeys } from '../testing/in-memory-key-port.js';
import {
  assertNoWorkForDisabledModules,
  createConsumerRegistry,
  defineConsumer,
  type ConsumerSpec,
} from './define-consumer.js';
import { classifyFailure, sanitiseFailure } from './error-sanitiser.js';
import { runConsumerDelivery, type ConsumerRuntime } from './run-consumer.js';

const NOW = new Date('2026-12-07T12:00:00.000Z');
const clock = { now: () => NOW };
const CANARY = 'CANARY-PAYLOAD-VALUE';

const spec = (overrides: Partial<ConsumerSpec> = {}): ConsumerSpec => ({
  name: 'document-control.submittal-outcome',
  module: 'workflow',
  subscribes: ['workflow.closed.v1'],
  ordering: 'none',
  runAs: { systemCapability: 'submittal.apply_workflow_outcome' },
  handler: () => Promise.resolve(),
  ...overrides,
});

describe('defineConsumer', () => {
  it('applies the ADR defaults and freezes the definition', () => {
    const consumer = defineConsumer(spec());
    expect(consumer).toMatchObject({ concurrency: 8, maxAttempts: 8, ordering: 'none' });
    expect(Object.isFrozen(consumer)).toBe(true);
  });

  it.each([
    ['an upper-case name', { name: 'Document-Control.x' }],
    ['a name with no module part', { name: 'submittal-outcome' }],
    ['no subscriptions', { subscribes: [] }],
    ['a duplicate subscription', { subscribes: ['workflow.closed.v1', 'workflow.closed.v1'] }],
    ['an unregistered event type', { subscribes: ['workflow.closed.v2'] }],
    ['a wildcard', { subscribes: ['workflow.*'] }],
    ['zero concurrency', { concurrency: 0 }],
    ['fractional attempts', { maxAttempts: 1.5 }],
  ])('refuses %s', (_label, overrides) => {
    expect(() => defineConsumer(spec(overrides))).toThrow();
  });

  it('refuses a consumer that names no product module', () => {
    expect(() => defineConsumer(spec({ module: 'nope' as never }))).toThrow(
      /no known product module/,
    );
  });

  it('refuses to start while a module that owns a consumer is switched off', () => {
    const consumer = defineConsumer(spec({ module: 'quality' }));
    const off = createModuleSwitches({ name: 'test', disabledModules: () => ['quality'] });
    const on = createModuleSwitches({ name: 'test', disabledModules: () => ['attendance'] });
    expect(() => {
      assertNoWorkForDisabledModules([consumer], off);
    }).toThrow(new RegExp(`"quality" cannot be switched off: consumer "${consumer.name}"`));
    expect(() => {
      assertNoWorkForDisabledModules([consumer], on);
    }).not.toThrow();
  });

  it('refuses an ordering mode that is not built, even from untyped callers', () => {
    expect(() => defineConsumer(spec({ ordering: 'per-aggregate' as never }))).toThrow(
      /not built yet/,
    );
  });

  it('refuses two consumers with one name and feeds the relay the same subscriptions', () => {
    const first = defineConsumer(spec());
    expect(() => createConsumerRegistry([first, first])).toThrow(/declared twice/);
    const registry = createConsumerRegistry([first]);
    expect(registry.subscriptions.consumersFor('workflow.closed.v1')).toEqual([first.name]);
    expect(registry.find(first.name)).toBe(first);
  });
});

describe('failure classification and sanitising', () => {
  it('keeps the code of a typed error', () => {
    expect(classifyFailure(new EventError(EVENT_ERROR_CODES.handlerNonRetryable))).toBe(
      'HANDLER_NON_RETRYABLE',
    );
  });

  it.each(['08006', '40001', '40P01', '55P03', '57014', '57P01'])(
    'treats SQLSTATE %s as DB_UNAVAILABLE, also when wrapped',
    (sqlState) => {
      const driver = Object.assign(new Error('boom'), { code: sqlState });
      expect(classifyFailure(new Error('wrapped', { cause: driver }))).toBe('DB_UNAVAILABLE');
    },
  );

  it('treats everything else as retryable', () => {
    expect(classifyFailure(new Error('nope'))).toBe('HANDLER_RETRYABLE');
    expect(classifyFailure(Object.assign(new Error('x'), { code: '23505' }))).toBe(
      'HANDLER_RETRYABLE',
    );
    expect(classifyFailure('a string')).toBe('HANDLER_RETRYABLE');
  });

  it('survives a cyclic cause chain', () => {
    const first = new Error('a');
    const second = new Error('b', { cause: first });
    (first as { cause?: unknown }).cause = second;
    expect(classifyFailure(first)).toBe('HANDLER_RETRYABLE');
  });

  it('builds an error that is only its code: no cause, no stack frames', () => {
    const sanitised = sanitiseFailure(EVENT_ERROR_CODES.handlerRetryable);
    expect(sanitised.message).toBe('HANDLER_RETRYABLE');
    expect(sanitised.cause).toBeUndefined();
    expect(sanitised.stack ?? '').not.toMatch(/\n\s+at /);
  });

  it('restores the stack trace limit afterwards', () => {
    const before = Error.stackTraceLimit;
    sanitiseFailure(EVENT_ERROR_CODES.handlerRetryable);
    expect(Error.stackTraceLimit).toBe(before);
  });
});

describe('runConsumerDelivery refusals before the database is touched', () => {
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const lines: string[] = [];
  const metrics = new InMemoryEventMetrics();
  const database = {
    withTenant: (): never => {
      throw new Error('the database must not be reached');
    },
    withScope: (): never => {
      throw new Error('the database must not be reached');
    },
  };
  const runtime: ConsumerRuntime = {
    database,
    keys: keys.verifyOnly(),
    clock,
    metrics,
    logger: {
      info: (fields, message) => lines.push(JSON.stringify({ fields, message })),
      warn: (fields, message) => lines.push(JSON.stringify({ fields, message })),
      error: (fields, message) => lines.push(JSON.stringify({ fields, message })),
    },
  };
  const consumer = defineConsumer(spec());

  const fields = (overrides: Partial<EnvelopeFields> = {}): EnvelopeFields =>
    workflowClosedEnvelope({ consumer: consumer.name, ...overrides });

  const failureOf = async (raw: unknown): Promise<string> => {
    try {
      await runConsumerDelivery(runtime, consumer, raw);
    } catch (error) {
      return error instanceof EventError ? error.message : `unexpected: ${String(error)}`;
    }
    return 'no error';
  };
  const sign = (envelopeFields: EnvelopeFields): Promise<EventEnvelope> =>
    signEnvelope(envelopeFields, keys);

  it('refuses a tampered envelope', async () => {
    const signed = await sign(fields());
    expect(await failureOf({ ...signed, tenantId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' })).toBe(
      'INVALID_ENVELOPE_SIGNATURE',
    );
  });

  it('refuses an envelope signed for another consumer', async () => {
    const signed = await sign(fields({ consumer: 'finance.other-consumer' }));
    expect(await failureOf(signed)).toBe('ENVELOPE_CONSUMER_MISMATCH');
  });

  it('refuses an envelope older than 33 days', async () => {
    const signed = await sign(fields({ occurredAt: '2026-10-01T00:00:00.000Z' }));
    expect(await failureOf(signed)).toBe('ENVELOPE_TOO_OLD');
  });

  it('records the handling time, and the publish latency on the first attempt only', async () => {
    const metrics = new InMemoryEventMetrics();
    const occurredAt = new Date(NOW.getTime() - 3_000).toISOString();
    const inserted = [{ eventId: 'x' }];
    const insert = {
      values: () => insert,
      onConflictDoNothing: () => insert,
      returning: () => Promise.resolve(inserted),
    };
    const measured: ConsumerRuntime = {
      ...runtime,
      metrics,
      database: {
        withTenant: (_tenantId, fn) => fn({ insert: () => insert } as never),
        withScope: (_scope, fn) => fn({ insert: () => insert } as never),
      },
    };
    await runConsumerDelivery(measured, consumer, await sign(fields({ occurredAt })), {
      attempt: 1,
    });
    await runConsumerDelivery(measured, consumer, await sign(fields({ occurredAt })), {
      attempt: 2,
    });

    expect(
      metrics.observations(EVENT_METRICS.consumerDurationSeconds, { consumer: consumer.name }),
    ).toEqual([0, 0]);
    expect(metrics.observations(EVENT_METRICS.publishLatencySeconds)).toEqual([3]);
  });

  it('records the handling time of a delivery that fails', async () => {
    const metrics = new InMemoryEventMetrics();
    const signed = await sign(fields({ payload: { nope: 1 } }));

    await expect(runConsumerDelivery({ ...runtime, metrics }, consumer, signed)).rejects.toThrow();

    expect(
      metrics.observations(EVENT_METRICS.consumerDurationSeconds, { consumer: consumer.name }),
    ).toEqual([0]);
  });

  it('refuses an event type with no registered contract', async () => {
    const signed = await sign(fields());
    await expect(
      runConsumerDelivery({ ...runtime, contracts: [] }, consumer, signed),
    ).rejects.toThrow('UNKNOWN_EVENT_VERSION');
  });

  it('refuses a payload that fails its contract, and logs no payload content', async () => {
    const signed = await sign(fields({ payload: { ...fields().payload, note: CANARY } }));
    expect(await failureOf(signed)).toBe('EVENT_CONTRACT_INVALID');
    expect(lines.join('\n')).not.toContain(CANARY);
  });

  it('refuses an aggregate type that disagrees with the contract', async () => {
    const signed = await sign(fields({ aggregateType: 'ipc' }));
    expect(await failureOf(signed)).toBe('EVENT_CONTRACT_INVALID');
  });

  it('counts each refusal with its reason and no tenant or event id label', async () => {
    const signed = await sign(fields({ aggregateType: 'ipc' }));
    await failureOf(signed);
    expect(
      metrics.read(EVENT_METRICS.consumerFailuresTotal, {
        consumer: consumer.name,
        event_type: 'workflow.closed.v1',
        reason: 'EVENT_CONTRACT_INVALID',
      }),
    ).toBeGreaterThanOrEqual(1);
  });

  it('keeps the failed contract out of Valkey: the thrown error is only the code', async () => {
    const signed = await sign(fields({ payload: { ...fields().payload, note: CANARY } }));
    try {
      await runConsumerDelivery(runtime, consumer, signed);
    } catch (error) {
      expect(String((error as Error).stack)).not.toContain(CANARY);
      expect((error as Error).cause).toBeUndefined();
      expect((error as Error).message).toBe('EVENT_CONTRACT_INVALID');
    }
    expect(workflowClosedV1.type).toBe('workflow.closed.v1');
  });
});
