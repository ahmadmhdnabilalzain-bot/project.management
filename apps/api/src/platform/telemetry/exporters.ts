import { OTLPTraceExporter as OtlpJsonTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { OTLPTraceExporter as OtlpProtoTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { ConsoleSpanExporter, type SpanExporter } from '@opentelemetry/sdk-trace';
import type { AppConfig } from '../../config/index.js';
import { type OnAttributesDropped, ScrubbingSpanExporter } from './span-scrubber.js';

type TelemetryConfig = AppConfig['telemetry'];

/** Bounds on the OTLP exporter so a slow or unreachable collector cannot hold requests (OB-7). */
const EXPORT_TIMEOUT_MS = 5_000;
const EXPORT_CONCURRENCY = 2;

function createInnerExporter(config: TelemetryConfig): SpanExporter {
  if (config.mode === 'console') {
    return new ConsoleSpanExporter();
  }
  if (config.endpoint === undefined) {
    // The config module guarantees an endpoint for `otlp`; fail loudly if that ever changes.
    throw new Error('TELEMETRY_MODE=otlp needs OTEL_EXPORTER_OTLP_ENDPOINT');
  }
  // Every option is explicit, so stray OTEL_* variables set by a platform change nothing.
  const options = {
    url: `${config.endpoint.replace(/\/+$/, '')}/v1/traces`,
    headers: { ...config.headers },
    timeoutMillis: EXPORT_TIMEOUT_MS,
    concurrencyLimit: EXPORT_CONCURRENCY,
  };
  return config.protocol === 'http/json'
    ? new OtlpJsonTraceExporter(options)
    : new OtlpProtoTraceExporter(options);
}

/** The span exporter for this process: the configured one, always behind the scrubbing wrapper. */
export function createSpanExporter(
  config: TelemetryConfig,
  onDropped?: OnAttributesDropped,
  /** Injectable so tests can collect in memory; the configured exporter by default. */
  inner: SpanExporter = createInnerExporter(config),
  onExportFailure?: () => void,
): SpanExporter {
  return new ScrubbingSpanExporter(inner, onDropped, undefined, onExportFailure);
}
