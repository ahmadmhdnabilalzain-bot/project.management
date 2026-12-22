/** Shared by the loaders of the background processes: same fail-fast behaviour as `register.ts`. */
import type { AppConfig } from '../../config/index.js';
import { reportStartupFailure } from '../logging/startup-failure.js';
import type { TelemetryHost } from './resource.js';
import { startTelemetry } from './start-telemetry.js';

export function registerTelemetry(
  service: 'relay' | 'worker',
  load: () => TelemetryHost & Pick<AppConfig, 'telemetry'>,
): void {
  try {
    startTelemetry(load());
  } catch (error) {
    reportStartupFailure(service, error);
    process.exit(1);
  }
}
