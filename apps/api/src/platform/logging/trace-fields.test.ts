import { context, trace, TraceFlags } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { TracerProvider } from '@opentelemetry/sdk-trace';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCapturingLogger } from '../../../test/support/capturing-logger.js';
import { createProcessLogger } from '../../processes/process-runtime.js';
import { workflowClosedEnvelope } from '../../../test/support/event-envelope.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { signEnvelope } from '../events/envelope.js';
import { defineConsumer } from '../events/consumers/define-consumer.js';
import { type ConsumerRuntime, runConsumerDelivery } from '../events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../events/testing/in-memory-key-port.js';
import { reportStartupFailure } from './startup-failure.js';

const TRACE_KEYS = ['trace_id', 'span_id', 'trace_flags'] as const;
const identity = { client: 'acme-build', version: 'v1.4.2', commit: 'abcdef1' };

const contextManager = new AsyncLocalStorageContextManager();
const provider = new TracerProvider();

beforeAll(() => {
  context.setGlobalContextManager(contextManager.enable());
  trace.setGlobalTracerProvider(provider);
});
afterAll(async () => {
  await provider.shutdown();
  context.disable();
  trace.disable();
});

const parse = (line: string): Record<string, unknown> =>
  JSON.parse(line) as Record<string, unknown>;

function processLogger() {
  const lines: string[] = [];
  const logger = createProcessLogger({ logLevel: 'info', ...identity }, 'worker', {
    write: (line: string) => {
      lines.push(line);
    },
  });
  return { logger, lastLine: () => parse(lines.at(-1) ?? '{}') };
}

const inSpan = <T>(run: (expected: Record<string, string>) => Promise<T>): Promise<T> =>
  trace.getTracer('test').startActiveSpan('work', async (span) => {
    const { traceId, spanId } = span.spanContext();
    try {
      return await run({ trace_id: traceId, span_id: spanId, trace_flags: '01' });
    } finally {
      span.end();
    }
  });

describe.each([
  ['API', () => createCapturingLogger()],
  ['relay and worker', processLogger],
])('trace fields on %s log lines', (_name, create) => {
  it('carries the ids of the active span, also after an await', async () => {
    const { logger, lastLine } = create();

    await inSpan(async (expected) => {
      await new Promise((resolve) => setImmediate(resolve));
      logger.info('after await');
      expect(lastLine()).toMatchObject(expected);
    });
  });

  it('has none of the three without a span', () => {
    const { logger, lastLine } = create();

    logger.info('outside');

    for (const key of TRACE_KEYS) {
      expect(lastLine()).not.toHaveProperty(key);
    }
  });

  it('has none for an invalid (all-zero) span context', () => {
    const { logger, lastLine } = create();
    const invalid = trace.wrapSpanContext({
      traceId: '0'.repeat(32),
      spanId: '0'.repeat(16),
      traceFlags: TraceFlags.NONE,
    });

    context.with(trace.setSpan(context.active(), invalid), () => {
      logger.info('invalid');
    });

    expect(lastLine()).not.toHaveProperty('trace_id');
  });

  it('keeps ids made of digits only, which redaction must not mistake for personal data', () => {
    const { logger, lastLine } = create();
    const digits = {
      traceId: '78419900112233445566778899001122',
      spanId: '9715012345678901',
      traceFlags: TraceFlags.SAMPLED,
    };

    context.with(trace.setSpan(context.active(), trace.wrapSpanContext(digits)), () => {
      logger.info({ ok: true }, 'digits');
    });

    expect(lastLine()).toMatchObject({ trace_id: digits.traceId, span_id: digits.spanId });
  });
});

describe('trace fields in an outbox handler', () => {
  it('are on the lines a consumer handler writes while its delivery runs in a span', async () => {
    const { logger, lastLine } = processLogger();
    const keys = new InMemoryEventKeys();
    keys.rotateTo('k1');
    let handled: Record<string, unknown> = {};
    const consumer = defineConsumer({
      name: 'document-control.submittal-outcome',
      module: 'workflow',
      subscribes: ['workflow.closed.v1'],
      ordering: 'none',
      runAs: { systemCapability: 'submittal.apply_workflow_outcome' },
      handler: () => {
        logger.info('handling');
        handled = lastLine();
        return Promise.resolve();
      },
    });
    // Just enough of a transaction for the inbox insert to report a first delivery.
    const inbox = {
      insert: () => ({
        values: () => ({ onConflictDoNothing: () => ({ returning: () => [{}] }) }),
      }),
    } as unknown as TenantTransaction;
    const runtime: ConsumerRuntime = {
      database: {
        withTenant: (_tenantId, run) => run(inbox),
        withScope: (): never => {
          throw new Error('this consumer is not bound to a project');
        },
      },
      keys: keys.verifyOnly(),
      clock: { now: () => new Date('2026-12-07T12:00:00.000Z') },
      logger,
    };
    const envelope = await signEnvelope(workflowClosedEnvelope({ consumer: consumer.name }), keys);

    await inSpan(async (expected) => {
      await expect(runConsumerDelivery(runtime, consumer, envelope)).resolves.toBe('applied');
      expect(handled).toMatchObject(expected);
    });
  });
});

describe('trace fields on a refused start', () => {
  it('has none: nothing was traced yet', () => {
    const lines: string[] = [];

    reportStartupFailure('worker', new Error('no'), identity, {
      write: (line: string) => {
        lines.push(line);
      },
    });

    for (const key of TRACE_KEYS) {
      expect(parse(lines[0] ?? '{}')).not.toHaveProperty(key);
    }
  });
});
