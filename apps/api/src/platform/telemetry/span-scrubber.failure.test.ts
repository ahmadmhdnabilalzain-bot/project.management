import {
  InMemorySpanExporter,
  type ReadableSpan,
  SimpleSpanProcessor,
  TracerProvider,
  type SpanExporter,
} from '@opentelemetry/sdk-trace';
import { type ExportResult, ExportResultCode } from '@opentelemetry/core';
import { describe, expect, it, vi } from 'vitest';
import { createScrubFailureReporter } from './scrub-failure.js';
import { sanitizeEventName, ScrubbingSpanExporter } from './span-scrubber.js';

/** A real finished span, recorded without any wrapper. */
function finishedSpan(attributes: Record<string, string | number>): ReadableSpan {
  const memory = new InMemorySpanExporter();
  const provider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter: memory })],
  });
  provider.getTracer('t').startSpan('GET /healthz', { attributes }).end();
  const [span] = memory.getFinishedSpans();
  if (span === undefined) {
    throw new Error('no span recorded');
  }
  return span;
}

describe('span exporter failure handling and event names', () => {
  const brokenSpan = {
    get name(): string {
      throw new Error('boom with CANARYsecretvalue inside');
    },
  } as unknown as ReadableSpan;

  it('drops a span rather than exporting it unscrubbed, and surfaces the failure', () => {
    const memory = new InMemorySpanExporter();
    const reports: unknown[] = [];
    const drops: number[] = [];
    const exporter = new ScrubbingSpanExporter(
      memory,
      (count) => drops.push(count),
      (error) => reports.push(error),
    );
    exporter.export([brokenSpan], () => undefined);
    expect(memory.getFinishedSpans()).toEqual([]);
    expect(drops).toEqual([1]);
    expect(reports).toHaveLength(1);
  });

  it('calls back FAILED and reports when the inner exporter throws synchronously', () => {
    const inner: SpanExporter = {
      export: () => {
        throw new Error('inner exploded');
      },
      shutdown: () => Promise.resolve(),
    };
    const reports: unknown[] = [];
    const results: ExportResult[] = [];
    new ScrubbingSpanExporter(inner, undefined, (error) => reports.push(error)).export([], (r) =>
      results.push(r),
    );
    expect(results).toEqual([{ code: ExportResultCode.FAILED }]);
    expect(reports).toHaveLength(1);
  });

  it('a throwing onDropped callback never escapes export() or drops a clean span', () => {
    const memory = new InMemorySpanExporter();
    const exporter = new ScrubbingSpanExporter(
      memory,
      () => {
        throw new Error('callback failed');
      },
      () => undefined,
    );
    expect(() => {
      exporter.export([finishedSpan({ 'pm.attempt': 1, 'user.comment': 'x' })], () => undefined);
      exporter.export([brokenSpan], () => undefined);
    }).not.toThrow();
    // The span with the undeclared key is still exported (scrubbed): the callback error did not drop it.
    expect(memory.getFinishedSpans()).toHaveLength(1);
    expect(memory.getFinishedSpans()[0]?.attributes).toEqual({ 'pm.attempt': 1 });
  });

  it('a throwing failure reporter cannot escape export() either', () => {
    const exporter = new ScrubbingSpanExporter(new InMemorySpanExporter(), undefined, () => {
      throw new Error('reporter failed');
    });
    expect(() => {
      exporter.export([brokenSpan], () => undefined);
    }).not.toThrow();
  });

  it('the default onDropped is a deliberate no-op (the counter is wired in the metrics slice)', () => {
    const memory = new InMemorySpanExporter();
    const exporter = new ScrubbingSpanExporter(memory);
    expect(() => {
      exporter.export([finishedSpan({ extra: 'x' })], () => undefined);
    }).not.toThrow();
    expect(memory.getFinishedSpans()[0]?.attributes).toEqual({});
  });

  describe('event names (the blocklist clause of sanitizeEventName)', () => {
    // These pass the shape rule, so only the blocklist stops them.
    it.each(['peer-203.0.113.7', 'id-784-1990-1234567-1'])('turns %s into "event"', (name) => {
      expect(sanitizeEventName(name)).toBe('event');
    });

    it.each(['exception', 'message.received', 'retry-scheduled'])('keeps %s', (name) => {
      expect(sanitizeEventName(name)).toBe(name);
    });

    it.each(['Exception', '', 'has space', 'a'.repeat(65), '1abc'])(
      'rejects the shape of %j',
      (name) => {
        expect(sanitizeEventName(name)).toBe('event');
      },
    );
  });

  it('warns with the error class only, at most once per interval', () => {
    const emitted: string[] = [];
    let clock = 0;
    const report = createScrubFailureReporter({
      now: () => clock,
      emit: (text) => emitted.push(text),
      intervalMs: 1_000,
    });
    report(new TypeError('CANARYmessage must never be reported'));
    report(new TypeError('second'));
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toContain('TypeError');
    expect(emitted[0]).not.toContain('CANARY');
    clock = 2_000;
    report(new RangeError('third'));
    expect(emitted).toHaveLength(2);
    expect(emitted[1]).toContain('RangeError');
    expect(emitted[1]).toContain('1 more');
  });

  it('emits a process warning by default when scrubbing throws', () => {
    const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    const exporter = new ScrubbingSpanExporter(new InMemorySpanExporter());
    exporter.export([brokenSpan], () => undefined);
    exporter.export([brokenSpan], () => undefined);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('Error');
    expect(String(warn.mock.calls[0]?.[0])).not.toContain('CANARY');
    warn.mockRestore();
  });
});
