/**
 * Entrypoint of the background-process test: the real relay or worker, with one consumer that
 * records what it handled, or with none (`idle-relay`, `idle-worker`). Run as a child process:
 * `tsx test/support/process-entry.ts <role> [handler delay ms] [installation check ms]`.
 */
import { sql } from 'drizzle-orm';
import { defineConsumer } from '../../src/platform/events/consumers/define-consumer.js';
import { runRelay, runWorker } from '../../src/processes/run-process.js';

/** How long the handler holds its transaction, so a test can stop a process in mid-batch. */
const handlerDelayMs = Number(process.argv[3] ?? 0);

const recorder = defineConsumer({
  name: 'test.recorder',
  module: 'workflow',
  subscribes: ['workflow.closed.v1'],
  ordering: 'none',
  runAs: { systemCapability: 'test.record' },
  concurrency: 2,
  handler: async ({ tx, event }) => {
    await new Promise((resolve) => setTimeout(resolve, handlerDelayMs));
    await tx.execute(sql`insert into t_handled (event_id) values (${event.envelope.eventId})`);
  },
});

const role = process.argv[2] ?? '';
const consumers = () => (role.startsWith('idle-') ? [] : [recorder]);
const checkMs = process.argv[4];
const options = checkMs === undefined ? {} : { installationCheckIntervalMs: Number(checkMs) };

if (role.endsWith('relay')) {
  runRelay(consumers, options);
} else {
  // `demo-worker` is the one demo process: the worker with the relay inside it.
  runWorker(consumers, role === 'demo-worker' ? ['--with-relay'] : [], options);
}
