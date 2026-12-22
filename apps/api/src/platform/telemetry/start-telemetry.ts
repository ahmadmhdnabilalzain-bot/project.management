import { context, metrics, propagation, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { BatchSpanProcessor, type SpanExporter, TracerProvider } from '@opentelemetry/sdk-trace';
import type { AppConfig } from '../../config/index.js';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { createSpanExporter } from './exporters.js';
import { buildInstrumentations } from './instrumentations.js';
import { createMetrics, type Metrics } from './metrics/meter-provider.js';
import { buildResource, type TelemetryHost } from './resource.js';
import { buildSampler } from './sampler.js';

export interface TelemetryHandle {
  /** Flushes and stops the SDK. Safe to call more than once. */
  readonly shutdown: () => Promise<void>;
}

const NOOP_HANDLE: TelemetryHandle = { shutdown: () => Promise.resolve() };

/** The handle of this process's SDK, so the bootstrap can flush it without importing the loader. */
let active: TelemetryHandle = NOOP_HANDLE;

/** Flushes and stops the SDK started by `startTelemetry`, if any. */
export function shutdownTelemetry(): Promise<void> {
  return active.shutdown();
}

/**
 * The span exporter with the telemetry counters wired in: every attribute the allow-list, the value
 * blocklist or a scrub failure removes adds to `pm.telemetry.attributes_dropped{trace}`, and every
 * failed export or scrub failure adds to `pm.telemetry.export_failures{trace}`.
 */
export function createTraceExporter(
  config: AppConfig['telemetry'],
  meters: Pick<Metrics, 'countDropped' | 'countFailure'>,
  inner?: SpanExporter,
): SpanExporter {
  return createSpanExporter(
    config,
    (count) => {
      meters.countDropped('trace', count);
    },
    inner,
    () => {
      meters.countFailure('trace');
    },
  );
}

/** Bound on the final flush so a stuck backend cannot hold the process open (ADR-0018 O3). */
const SHUTDOWN_TIMEOUT_MS = 5_000;

/**
 * Starts the OpenTelemetry SDK for this process (ADR-0018 slice 2).
 *
 * - `off`: nothing is started, every API call stays a no-op, and no global is touched.
 * - `otlp` and `console`: registers the provider with the resource, the head sampler, async
 *   context and the W3C Trace Context propagator (no baggage), and the meter provider with its
 *   views. Spans and metrics go to the configured exporter only through the scrubbing wrappers,
 *   so nothing leaves the process unfiltered.
 */
export function startTelemetry(
  config: TelemetryHost & Pick<AppConfig, 'telemetry'>,
): TelemetryHandle {
  if (config.telemetry.mode === 'off') {
    return NOOP_HANDLE;
  }
  const resource = buildResource(config);
  const meters = createMetrics(config.telemetry, resource);
  const provider = new TracerProvider({
    resource,
    sampler: buildSampler(config.telemetry.traceSampleRatio),
    // Bounded queue and batch size; export is asynchronous, so requests never wait on it.
    spanProcessors: [
      new BatchSpanProcessor({
        exporter: createTraceExporter(config.telemetry, meters),
        maxQueueSize: 2_048,
        maxExportBatchSize: 512,
        scheduledDelayMillis: 5_000,
        exportTimeoutMillis: 5_000,
      }),
    ],
  });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  trace.setGlobalTracerProvider(provider);
  metrics.setGlobalMeterProvider(meters.provider);
  const unregister = registerInstrumentations({
    instrumentations: buildInstrumentations(),
    tracerProvider: provider,
    meterProvider: meters.provider,
  });

  let stopped: Promise<void> | undefined;
  active = {
    shutdown: () => {
      unregister();
      stopped ??= Promise.all([
        provider.forceFlush({ timeoutMillis: SHUTDOWN_TIMEOUT_MS }).then(() => provider.shutdown()),
        meters.provider
          .forceFlush({ timeoutMillis: SHUTDOWN_TIMEOUT_MS })
          .then(() => meters.provider.shutdown()),
      ]).then(() => undefined);
      return stopped;
    },
  };
  return active;
}
