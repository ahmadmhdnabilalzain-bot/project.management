/** Loader for `node --import ./dist/platform/telemetry/register-worker.js dist/worker.js`. */
import { loadWorkerConfigFromProcess } from '../../config/process-config.js';
import { registerTelemetry } from './register-process.js';

registerTelemetry('worker', () =>
  loadWorkerConfigFromProcess({ withRelay: process.argv.includes('--with-relay') }),
);
