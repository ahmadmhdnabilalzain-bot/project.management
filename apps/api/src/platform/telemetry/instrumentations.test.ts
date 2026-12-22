import { describe, expect, it } from 'vitest';
import { buildInstrumentations, isProbePath } from './instrumentations.js';

describe('probe paths are never traced', () => {
  it.each([
    '/healthz',
    '/readyz',
    '/startupz',
    '/api/healthz',
    '/api/health',
    '/api/ready',
    '/readyz?x=1',
  ])('ignores %s', (url) => {
    expect(isProbePath(url)).toBe(true);
  });

  it.each([
    '/api/things/1',
    '/api/healthzz',
    '/api/projects/health',
    // An administrator's route under a probe's path is a normal request.
    '/api/health/details',
    undefined,
    '',
  ])('traces %s', (url) => {
    expect(isProbePath(url)).toBe(false);
  });
});

describe('instrumentation list (ADR-0018 O2)', () => {
  const instrumentations = buildInstrumentations();
  const byName = (name: string) => instrumentations.find((i) => i.instrumentationName === name);

  it('names exactly HTTP, pg, the Node runtime and undici', () => {
    expect(instrumentations.map((i) => i.instrumentationName).sort()).toEqual([
      '@opentelemetry/instrumentation-http',
      '@opentelemetry/instrumentation-pg',
      '@opentelemetry/instrumentation-runtime-node',
      '@opentelemetry/instrumentation-undici',
    ]);
  });

  it('copies no header to a span and captures no statement values', () => {
    const http = byName('@opentelemetry/instrumentation-http')?.getConfig() as Record<
      string,
      unknown
    >;
    const undici = byName('@opentelemetry/instrumentation-undici')?.getConfig() as Record<
      string,
      unknown
    >;
    const pg = byName('@opentelemetry/instrumentation-pg')?.getConfig() as Record<string, unknown>;
    expect(http['headersToSpanAttributes']).toBeUndefined();
    expect(undici['headersToSpanAttributes']).toBeUndefined();
    expect(pg).toMatchObject({
      enhancedDatabaseReporting: false,
      addSqlCommenterCommentToQueries: false,
      ignoreConnectSpans: true,
      requireParentSpan: true,
    });
  });
});
