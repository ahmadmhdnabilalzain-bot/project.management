/** Shared by the loaders of the background processes: same fail-fast behaviour as `register.ts`. */
import type { AppConfig } from '../../config/index.js';
import { ConfigValidationError } from '../../config/index.js';
import type { TelemetryHost } from './resource.js';
import { startTelemetry } from './start-telemetry.js';

export function registerTelemetry(load: () => TelemetryHost & Pick<AppConfig, 'telemetry'>): void {
  try {
    startTelemetry(load());
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }
}
