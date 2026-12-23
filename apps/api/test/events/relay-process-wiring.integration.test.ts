/** The relay process hands its relay the retention purge and the queue reader (#368). */
import { generateKeyPairSync } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadRelayConfig } from '../../src/config/process-config.js';
import { BullmqEventTransport } from '../../src/platform/events/relay/publisher.js';
import { startRelayProcess } from '../../src/processes/relay-process.js';
import { exampleConsumer } from './example-consumer.js';
import { type EventsFixture, startEventsFixture, TENANT_A, waitFor } from './support.js';

let fixture: EventsFixture;

beforeAll(async () => {
  fixture = await startEventsFixture();
});

afterAll(async () => {
  await fixture.stop();
});

describe('the relay process', () => {
  it('purges old published rows and reads the queues for the gauges', async () => {
    const read = vi.spyOn(BullmqEventTransport.prototype, 'queueStats');
    await fixture.postgres.adminPool.query(
      `insert into outbox_event (tenant_id, event_type, aggregate_type, aggregate_id,
         aggregate_version, payload, actor_type, occurred_at, correlation_id, published_at)
       values ($1, 'x.y.v1', 'x', gen_random_uuid(), 1, '{}', 'system', now(), 'c',
         now() - interval '20 days')`,
      [TENANT_A],
    );
    const { privateKey } = generateKeyPairSync('ed25519');
    const config = loadRelayConfig({
      NODE_ENV: 'test',
      DEPLOYMENT_PROFILE: 'local',
      TELEMETRY_MODE: 'off',
      LOG_LEVEL: 'silent',
      VALKEY_URL: fixture.valkey.url,
      EVENTS_RELAY_DATABASE_URL: fixture.postgres.urlFor('pm_relay'),
      EVENTS_RELAY_POLL_INTERVAL_MS: '50',
      EVENTS_SIGNING_KEY_ID: 'k1',
      EVENTS_SIGNING_PRIVATE_KEY: privateKey
        .export({ type: 'pkcs8', format: 'der' })
        .toString('base64'),
    });
    const relay = await startRelayProcess(config, [exampleConsumer('runtime.wiring')], {
      serveHealth: false,
    });
    try {
      await waitFor('the old row purged', async () => {
        const left = await fixture.postgres.adminPool.query('select 1 from outbox_event');
        return left.rowCount === 0 || undefined;
      });
      // The purge opens a tick and the queues are read as it closes.
      await waitFor('the queues read', () =>
        Promise.resolve(read.mock.calls.length > 0 || undefined),
      );
      expect(read).toHaveBeenCalledWith(['runtime.wiring']);
    } finally {
      await relay.stop();
    }
  });
});
