/**
 * Loader for `node --import ./dist/platform/telemetry/register.js` (ADR-0018 O2). Importing this
 * file starts the SDK before the application modules load, so instrumentation can patch them.
 * Settings come from the single config module. `main.ts` flushes it on shutdown through
 * `shutdownTelemetry`, which reaches the same module instance.
 */
import { loadConfigFromProcess } from '../../config/index.js';
import { reportStartupFailure } from '../logging/startup-failure.js';
import { startTelemetry } from './start-telemetry.js';

try {
  startTelemetry(loadConfigFromProcess());
} catch (error) {
  // Same fail-fast behaviour as `main.ts`.
  reportStartupFailure('api', error);
  process.exit(1);
}
