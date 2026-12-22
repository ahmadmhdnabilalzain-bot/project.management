import { FastifyOtelInstrumentation } from '@fastify/otel';
import type { Instrumentation } from '@opentelemetry/instrumentation';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { RuntimeNodeInstrumentation } from '@opentelemetry/instrumentation-runtime-node';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';

/**
 * Paths that are never traced or counted (ADR-0018 O4): the probes, under both the names in the
 * ADR and the ones the API serves until the rename in slice 5.
 */
const PROBE_PATH = /^(?:\/api)?\/(?:healthz|readyz|startupz|health|ready)\/?$/;

export function isProbePath(url: string | undefined): boolean {
  if (url === undefined) {
    return false;
  }
  const path = url.split('?', 1)[0] ?? '';
  return PROBE_PATH.test(path);
}

/**
 * The instrumentations this service uses, each named, with options that keep data out
 * (ADR-0018 O2, least privilege). Not the auto-instrumentations meta package.
 *
 * - No request or response header is copied to a span (`headersToSpanAttributes` is unset), and
 *   no body is ever read: bodies are never captured.
 * - Database spans carry no statement values (`enhancedDatabaseReporting` false), no SQL comment is
 *   added to queries, connection spans are off and a database span needs a parent request.
 * - Whatever these libraries record still passes the span allow-list, so an attribute they add
 *   that is not declared never leaves the process.
 * - The Fastify route spans come from `@fastify/otel`, registered on the HTTP adapter in the
 *   bootstrap before routes (see `create-app.ts`).
 */
export function buildInstrumentations(): Instrumentation[] {
  return [
    new HttpInstrumentation({
      ignoreIncomingRequestHook: (request) => isProbePath(request.url),
      requireParentforOutgoingSpans: true,
    }),
    new PgInstrumentation({
      enhancedDatabaseReporting: false,
      addSqlCommenterCommentToQueries: false,
      ignoreConnectSpans: true,
      requireParentSpan: true,
    }),
    new UndiciInstrumentation({ requireParentforSpans: true }),
    // Event loop and heap (ADR-0018 O8). The metric registry decides which of them leave.
    new RuntimeNodeInstrumentation(),
  ];
}

/**
 * Route spans for Fastify (`http.route`, the handler span). Its plugin must be registered on the
 * adapter before the routes: `configureHttpApp` does that when telemetry is on. Probes are
 * ignored here too.
 */
export function createFastifyOtel(): FastifyOtelInstrumentation {
  return new FastifyOtelInstrumentation({ ignorePaths: (options) => isProbePath(options.url) });
}
