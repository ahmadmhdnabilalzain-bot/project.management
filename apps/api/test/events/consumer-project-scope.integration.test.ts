import type { EventEnvelope } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { systemClock } from '../../src/platform/events/clock.js';
import {
  type ConsumerDefinition,
  type ConsumerSpec,
  defineConsumer,
} from '../../src/platform/events/consumers/define-consumer.js';
import {
  type ConsumerRuntime,
  runConsumerDelivery,
} from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import {
  type EventsFixture,
  recordingLogger,
  signedEnvelopeFor,
  startEventsFixture,
} from './support.js';

/**
 * A consumer may ask for named event types to run inside the event's project. The project comes
 * from the signed envelope only, never from the payload (ADR-0005 R9, ADR-0015 D5).
 */
const PROJECT = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const EVENT = 'workflow.closed.v1';

let fixture: EventsFixture;
const keys = new InMemoryEventKeys();
const seen: (string | null)[] = [];

const spec = (overrides: Partial<ConsumerSpec> = {}): ConsumerSpec => ({
  name: 'alpha.scoped',
  module: 'workflow',
  subscribes: [EVENT],
  ordering: 'none',
  runAs: { systemCapability: 'test.apply' },
  handler: async ({ tx }) => {
    const result = await tx.execute<{ project: string | null }>(
      sql`select nullif(current_setting('app.project_id', true), '') as project`,
    );
    seen.push(result.rows[0]?.project ?? null);
  },
  ...overrides,
});

const runtime = (): ConsumerRuntime => ({
  database: fixture.database,
  keys: keys.verifyOnly(),
  clock: systemClock,
  logger: recordingLogger(),
});

const deliver = async (consumer: ConsumerDefinition, envelope: Promise<EventEnvelope>) =>
  runConsumerDelivery(runtime(), consumer, await envelope);

beforeAll(async () => {
  keys.rotateTo('k1');
  fixture = await startEventsFixture();
});

afterAll(async () => {
  await fixture.stop();
});

describe('project-bound event types', () => {
  it('refuses a project binding for an event the consumer does not subscribe to', () => {
    expect(() => defineConsumer(spec({ projectBound: ['workflow.returned.v1'] }))).toThrow(
      /projectBound/,
    );
  });

  it('runs an opted-in event inside the envelope project', async () => {
    const consumer = defineConsumer(spec({ projectBound: [EVENT] }));
    await deliver(consumer, signedEnvelopeFor(consumer.name, keys, { projectId: PROJECT }));
    expect(seen.at(-1)).toBe(PROJECT);
  });

  it('binds no project for a consumer that did not opt in', async () => {
    const consumer = defineConsumer(spec({ name: 'alpha.unscoped' }));
    await deliver(consumer, signedEnvelopeFor(consumer.name, keys, { projectId: PROJECT }));
    expect(seen.at(-1)).toBeNull();
  });

  it('fails an opted-in event that names no project, without running the handler', async () => {
    const consumer = defineConsumer(spec({ name: 'alpha.no-project', projectBound: [EVENT] }));
    const before = seen.length;
    await expect(
      deliver(consumer, signedEnvelopeFor(consumer.name, keys, { projectId: null })),
    ).rejects.toThrow(/EVENT_CONTRACT_INVALID/);
    expect(seen).toHaveLength(before);
  });
});
