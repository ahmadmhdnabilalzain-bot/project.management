import { type TracerProvider, trace } from '@opentelemetry/api';
import type { AppConfig } from '../../config/index.js';

export const SDK_NOT_REGISTERED_MESSAGE =
  'telemetry enabled but SDK not registered (is `--import` missing?)';

/** True when a real tracer provider is installed behind the API's proxy (not the no-op one). */
function hasRegisteredProvider(): boolean {
  const proxy = trace.getTracerProvider() as TracerProvider & {
    getDelegate?: () => TracerProvider;
  };
  const delegate = proxy.getDelegate?.() ?? proxy;
  return delegate.constructor.name !== 'NoopTracerProvider';
}

/**
 * Startup self-check (ADR-0018 O2). If telemetry is on but the global tracer provider is still
 * the no-op one, the loader was not run first: refuse to start rather than lose spans silently.
 */
export function assertTelemetryRegistered(config: Pick<AppConfig, 'telemetry'>): void {
  if (config.telemetry.mode !== 'off' && !hasRegisteredProvider()) {
    throw new Error(SDK_NOT_REGISTERED_MESSAGE);
  }
}
