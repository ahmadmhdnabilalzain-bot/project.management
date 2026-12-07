import { SpanStatusCode, trace } from '@opentelemetry/api';
import {
  InMemorySpanExporter,
  type ReadableSpan,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DECLARED_ATTRIBUTES, isSensitiveKey } from '../redaction/index.js';
import { ScrubbingSpanExporter, scrubSpan } from './span-scrubber.js';

// Fabricated canaries: recognisable substrings that must never be exported.
const CANARIES = {
  bearer: 'Bearer CANARYbearer0123456789',
  jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJjYW5hcnkiOjF9.CANARYsig',
  email: 'canary.email@example.test',
  phone: '+971 50 CANARY'.replace('CANARY', '123 4567'),
  iban: 'AE070331234567890123456',
  presigned: 'https://files.example.test/o?X-Amz-Signature=CANARYsignature',
  passport: 'CANARYpassport-P1234567',
  sql: 'select * from workers where passport = CANARYsqlvalue',
  statusMessage: 'duplicate key value (CANARYstatus)',
  exceptionMessage: 'invalid input syntax: "CANARYexception"',
};
const CANARY_MARKERS = ['CANARY', 'canary.email', '123 4567', 'AE0703312345', 'eyJhbG'];

function recordSpans(wrap: boolean, drops?: number[]) {
  const memory = new InMemorySpanExporter();
  const exporter = wrap ? new ScrubbingSpanExporter(memory, (count) => drops?.push(count)) : memory;
  const provider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter })],
  });
  return { provider, memory };
}

function emitCanarySpan(provider: TracerProvider): void {
  const tracer = provider.getTracer('test');
  const linked = tracer.startSpan('linked');
  const span = tracer.startSpan(
    `GET /v1/projects/0b6f1c2e-8d4a-4f3b-9c1e-2a7d5e6f7a81/${CANARIES.passport}`,
    {
      links: [
        {
          context: linked.spanContext(),
          attributes: { 'pm.consumer': CANARIES.bearer, other: CANARIES.email },
        },
      ],
      attributes: {
        'http.route': '/v1/projects/{projectId}',
        'url.full': CANARIES.presigned,
        'db.query.text': CANARIES.sql,
        'user.comment': CANARIES.email, // free text, undeclared
        'error.type': CANARIES.jwt, // declared key, canary inside the value
        'pm.error.code': CANARIES.email,
        'server.address': CANARIES.presigned,
        'pm.consumer': CANARIES.phone,
        'pm.event.type': CANARIES.iban,
        'pm.ai.feature': CANARIES.bearer,
      },
    },
  );
  span.addEvent('exception', {
    'exception.type': 'UniqueViolation',
    'exception.message': CANARIES.exceptionMessage,
    'exception.stacktrace': CANARIES.sql,
  });
  span.addEvent('note', { text: CANARIES.passport, 'pm.attempt': 2 });
  span.setStatus({ code: SpanStatusCode.ERROR, message: CANARIES.statusMessage });
  span.end();
  linked.end();
}

function serialise(spans: readonly ReadableSpan[]): string {
  return JSON.stringify(
    spans.map((s) => ({
      name: s.name,
      attributes: s.attributes,
      events: s.events,
      links: s.links.map((l) => ({ attributes: l.attributes })),
      status: s.status,
      resource: s.resource.attributes,
    })),
  );
}

describe('span scrubbing exporter (ADR-0018 T1, T3)', () => {
  it('control: without the wrapper the canaries are exported (the test is not vacuous)', () => {
    const { provider, memory } = recordSpans(false);
    emitCanarySpan(provider);
    const out = serialise(memory.getFinishedSpans());
    expect(CANARY_MARKERS.some((marker) => out.includes(marker))).toBe(true);
  });

  it('exports no canary, including canaries inside the value of a declared key', () => {
    const drops: number[] = [];
    const { provider, memory } = recordSpans(true, drops);
    emitCanarySpan(provider);
    const spans = memory.getFinishedSpans();
    const out = serialise(spans);
    for (const marker of CANARY_MARKERS) {
      expect(out, marker).not.toContain(marker);
    }
    const main = spans.find((s) => s.name !== 'linked');
    expect(main?.attributes).toEqual({ 'http.route': '/v1/projects/{projectId}' });
    expect(main?.name).toBe('GET unmatched');
    expect(main?.status).toEqual({ code: SpanStatusCode.ERROR });
    const exception = main?.events.find((e) => e.name === 'exception');
    expect(exception?.attributes).toEqual({ 'exception.type': 'UniqueViolation' });
    expect(main?.events.find((e) => e.name === 'note')?.attributes).toEqual({ 'pm.attempt': 2 });
    expect(drops.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(10);
  });

  it('counts an unknown key, including an unlisted pm.* key, as dropped (T3)', () => {
    const drops: number[] = [];
    const { provider, memory } = recordSpans(true, drops);
    provider
      .getTracer('t')
      .startSpan('GET /healthz', { attributes: { 'pm.unlisted': 'x', 'pm.attempt': 1 } })
      .end();
    expect(memory.getFinishedSpans()[0]?.attributes).toEqual({ 'pm.attempt': 1 });
    expect(drops.reduce((a, b) => a + b, 0)).toBe(1);
  });

  it('does not mutate the original span and keeps spanContext working on the copy', () => {
    const memory = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter: memory })],
    });
    provider
      .getTracer('t')
      .startSpan('x', { attributes: { 'user.comment': 'keep me' } })
      .end();
    const [original] = memory.getFinishedSpans();
    if (original === undefined) {
      throw new Error('no span recorded');
    }
    const copy = scrubSpan(original, () => undefined);
    expect(original.attributes).toEqual({ 'user.comment': 'keep me' });
    expect(copy.attributes).toEqual({});
    expect(copy.spanContext().traceId).toBe(original.spanContext().traceId);
  });

  it('drops a span rather than exporting it unscrubbed when scrubbing throws', () => {
    const memory = new InMemorySpanExporter();
    const exporter = new ScrubbingSpanExporter(memory);
    const broken = {
      get name(): string {
        throw new Error('boom');
      },
    } as unknown as ReadableSpan;
    exporter.export([broken], () => undefined);
    expect(memory.getFinishedSpans()).toEqual([]);
  });
});

describe('a span never carries a redacted field (ADR-0018 T2)', () => {
  const declared = DECLARED_ATTRIBUTES.map((a) => a.key);
  const keyArb = fc.oneof(
    fc.constantFrom(...declared),
    fc.constantFrom('emiratesId', 'salary', 'passport_enc', 'url.full', 'amount'),
    fc.string({ maxLength: 20 }),
  );
  const valueArb = fc.oneof(
    fc.string({ maxLength: 60 }),
    fc.double(),
    fc.boolean(),
    fc.constant(null),
    fc.array(fc.string({ maxLength: 20 }), { maxLength: 4 }),
    fc.dictionary(fc.string({ maxLength: 5 }), fc.string({ maxLength: 5 })),
  );

  it('exports only declared, non-sensitive keys and no signing parameter', () => {
    fc.assert(
      fc.property(fc.dictionary(keyArb, valueArb), (attrs) => {
        const { provider, memory } = recordSpans(true);
        provider.getTracer('t').startSpan('GET /healthz', { attributes: attrs }).end();
        const exported = memory.getFinishedSpans()[0]?.attributes ?? {};
        for (const [key, value] of Object.entries(exported)) {
          expect(declared).toContain(key);
          expect(isSensitiveKey(key)).toBe(false);
          expect(JSON.stringify(value)).not.toMatch(/X-Amz-[A-Za-z-]+=[^&\s"']+/i);
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe('global state', () => {
  it('leaves the global tracer provider alone', () => {
    expect(trace.getTracerProvider().constructor.name).toBe('ProxyTracerProvider');
  });
});
