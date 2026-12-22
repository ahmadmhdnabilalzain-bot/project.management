// Test only, mounted into the shipped API image by smoke_images.py: the image's own relay or
// worker with one consumer that needs no other module, so the run tests the transport alone. Its
// effect is the inbox row the worker writes for every event it consumes.
//
//   node --import ./dist/platform/telemetry/register-<role>.js smoke/consumer.mjs <role>
import { defineConsumer } from '../dist/platform/events/consumers/define-consumer.js';
import { runRelay, runWorker } from '../dist/processes/run-process.js';

const consumers = () => [
  defineConsumer({
    name: 'smoke.consumer',
    module: 'workflow',
    subscribes: ['workflow.closed.v1'],
    ordering: 'none',
    runAs: { systemCapability: 'smoke.consume' },
    handler: async () => {},
  }),
];

if (process.argv[2] === 'relay') {
  runRelay(consumers);
} else {
  runWorker(consumers, []);
}
