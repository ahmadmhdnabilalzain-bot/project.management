/**
 * Log-to-trace correlation (ADR-0018 O9). The three names are OpenTelemetry's, in its snake_case,
 * so any log backend joins a line to its trace without configuration.
 */
import { isSpanContextValid, trace } from '@opentelemetry/api';

export interface TraceFields {
  readonly trace_id?: string;
  readonly span_id?: string;
  readonly trace_flags?: string;
}

/** The ids of the span the caller runs in. Empty without one: never an all-zero id. */
export function activeTraceFields(): TraceFields {
  // A new object every time: pino writes the line's own fields into what a mixin returns.
  const span = trace.getActiveSpan()?.spanContext();
  if (span === undefined || !isSpanContextValid(span)) {
    return {};
  }
  return {
    trace_id: span.traceId,
    span_id: span.spanId,
    trace_flags: span.traceFlags.toString(16).padStart(2, '0'),
  };
}
