import { OTLPMetricExporter as OtlpJsonMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPMetricExporter as OtlpProtoMetricExporter } from '@opentelemetry/exporter-metrics-otlp-proto';
import type { Resource } from '@opentelemetry/resources';
import {
  ConsoleMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
  type PushMetricExporter,
} from '@opentelemetry/sdk-metrics';
import type { AppConfig } from '../../../config/index.js';
import { createCounter, type TypedCounter } from './instruments.js';
import { ScrubbingMetricExporter } from './metric-scrubber.js';
import type { TELEMETRY_SIGNALS } from './registry.js';
import { buildMetricViews } from './views.js';

type TelemetryConfig = AppConfig['telemetry'];
type Signal = (typeof TELEMETRY_SIGNALS)[number];

const EXPORT_TIMEOUT_MS = 5_000;
const EXPORT_CONCURRENCY = 2;

function createInnerMetricExporter(config: TelemetryConfig): PushMetricExporter {
  if (config.mode === 'console') {
    return new ConsoleMetricExporter();
  }
  if (config.endpoint === undefined) {
    throw new Error('TELEMETRY_MODE=otlp needs OTEL_EXPORTER_OTLP_ENDPOINT');
  }
  const options = {
    url: `${config.endpoint.replace(/\/+$/, '')}/v1/metrics`,
    headers: { ...config.headers },
    timeoutMillis: EXPORT_TIMEOUT_MS,
    concurrencyLimit: EXPORT_CONCURRENCY,
  };
  return config.protocol === 'http/json'
    ? new OtlpJsonMetricExporter(options)
    : new OtlpProtoMetricExporter(options);
}

export interface Metrics {
  readonly provider: MeterProvider;
  /** Adds to `pm.telemetry.attributes_dropped` for the given signal. */
  readonly countDropped: (signal: Signal, count: number) => void;
  /** Adds one to `pm.telemetry.export_failures` for the given signal. */
  readonly countFailure: (signal: Signal) => void;
  /** Failures counted so far in this process, also when no export can carry the metric. */
  readonly failuresOf: (signal: Signal) => number;
}

/**
 * The meter provider for this process: registered views (allow-list, closed values, series
 * bounds), the scrubbing exporter in front of the configured one, and a periodic reader at the
 * configured interval. `reader` is injectable so tests can collect in memory.
 */
export function createMetrics(
  config: TelemetryConfig,
  resource: Resource,
  exporter: PushMetricExporter = createInnerMetricExporter(config),
): Metrics {
  // The counter needs the provider, and the provider's views need the callback: break the cycle.
  const dropped: { counter?: TypedCounter<'pm.telemetry.attributes_dropped'> } = {};
  const failures: { counter?: TypedCounter<'pm.telemetry.export_failures'> } = {};
  const countDropped = (signal: Signal, count: number): void => {
    if (count > 0) {
      dropped.counter?.add(count, { 'pm.telemetry.signal': signal });
    }
  };
  const failed = new Map<Signal, number>();
  const failuresOf = (signal: Signal): number => failed.get(signal) ?? 0;
  const countFailure = (signal: Signal): void => {
    failed.set(signal, failuresOf(signal) + 1);
    failures.counter?.add(1, { 'pm.telemetry.signal': signal });
  };
  const reader = new PeriodicExportingMetricReader({
    exporter: new ScrubbingMetricExporter(
      exporter,
      (count) => {
        countDropped('metric', count);
      },
      undefined,
      () => {
        countFailure('metric');
      },
    ),
    exportIntervalMillis: config.metricIntervalMs,
    exportTimeoutMillis: EXPORT_TIMEOUT_MS,
  });
  const provider = new MeterProvider({
    resource,
    readers: [reader],
    views: buildMetricViews((count) => {
      countDropped('metric', count);
    }),
  });
  dropped.counter = createCounter(
    provider.getMeter('pm.telemetry'),
    'pm.telemetry.attributes_dropped',
  );
  failures.counter = createCounter(
    provider.getMeter('pm.telemetry'),
    'pm.telemetry.export_failures',
  );
  return { provider, countDropped, countFailure, failuresOf };
}
