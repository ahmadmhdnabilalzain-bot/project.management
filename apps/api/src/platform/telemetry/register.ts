/**
 * Loader for `node --import ./dist/platform/telemetry/register.js` (ADR-0018 O2). Importing this
 * file starts the SDK before the application modules load, so instrumentation can patch them.
 * Settings come from the single config module. `main.ts` flushes it on shutdown through
 * `shutdownTelemetry`, which reaches the same module instance.
 */
import { ConfigValidationError, loadConfigFromProcess } from '../../config/index.js';
import { startTelemetry } from './start-telemetry.js';

try {
  startTelemetry(loadConfigFromProcess());
} catch (error) {
  // Same fail-fast behaviour as `main.ts`: a readable list of problems, not a stack trace.
  if (error instanceof ConfigValidationError) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
  throw error;
}
