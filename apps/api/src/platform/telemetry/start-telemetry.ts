import { context, propagation, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { BatchSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace';
import type { AppConfig } from '../../config/index.js';
import { createSpanExporter } from './exporters.js';
import { buildResource } from './resource.js';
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

/** Bound on the final flush so a stuck backend cannot hold the process open (ADR-0018 O3). */
const SHUTDOWN_TIMEOUT_MS = 5_000;

/**
 * Starts the OpenTelemetry SDK for this process (ADR-0018 slice 2).
 *
 * - `off`: nothing is started, every API call stays a no-op, and no global is touched.
 * - `otlp` and `console`: registers the provider with the resource, the head sampler, async
 *   context and the W3C Trace Context propagator (no baggage). Spans go to the configured
 *   exporter only through the scrubbing wrapper, so nothing leaves the process unfiltered.
 */
export function startTelemetry(config: AppConfig): TelemetryHandle {
  if (config.telemetry.mode === 'off') {
    return NOOP_HANDLE;
  }
  const provider = new TracerProvider({
    resource: buildResource(config),
    sampler: buildSampler(config.telemetry.traceSampleRatio),
    // Bounded queue and batch size; export is asynchronous, so requests never wait on it.
    spanProcessors: [
      new BatchSpanProcessor({
        exporter: createSpanExporter(config.telemetry),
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

  let stopped: Promise<void> | undefined;
  active = {
    shutdown: () => {
      stopped ??= provider
        .forceFlush({ timeoutMillis: SHUTDOWN_TIMEOUT_MS })
        .then(() => provider.shutdown());
      return stopped;
    },
  };
  return active;
}
