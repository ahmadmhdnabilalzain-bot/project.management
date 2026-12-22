import { type Attributes, SpanStatusCode } from '@opentelemetry/api';
import { ExportResultCode } from '@opentelemetry/core';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  type ResourceMetrics,
} from '@opentelemetry/sdk-metrics';
import {
  InMemorySpanExporter,
  type ReadableSpan,
  type SpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../config/index.js';
import { createMetrics } from './metrics/meter-provider.js';
import { createTraceExporter } from './start-telemetry.js';

const config = loadConfig({
  DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
  DEPLOYMENT_PROFILE: 'local',
  TELEMETRY_MODE: 'console',
}).telemetry;

interface Point {
  readonly attributes: Attributes;
  readonly value: unknown;
}

function counterPoints(batches: ResourceMetrics[], name: string, signal: string): Point[] {
  return batches
    .flatMap((b) => b.scopeMetrics)
    .flatMap((s) => s.metrics)
    .filter((m) => m.descriptor.name === name)
    .flatMap((m): Point[] => m.dataPoints)
    .filter((p) => p.attributes['pm.telemetry.signal'] === signal);
}

describe('pm.telemetry.attributes_dropped is wired to the trace exporter (ADR-0018 O8)', () => {
  it('counts every attribute the span scrubber removes, under signal "trace"', async () => {
    const metricsMemory = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
    const meters = createMetrics(config, resourceFromAttributes({}), metricsMemory);
    const spans = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [
        new SimpleSpanProcessor({ exporter: createTraceExporter(config, meters, spans) }),
      ],
    });
    provider
      .getTracer('t')
      .startSpan('GET /healthz', {
        attributes: {
          'http.route': '/healthz', // kept
          'user.comment': 'free text', // undeclared: dropped
          'error.type': 'Bearer abcdefgh12345678', // blocked value: dropped
          'pm.consumer': '10.0.0.1', // IP in a declared key: dropped
        },
      })
      .end();
    await meters.provider.forceFlush();
    expect(spans.getFinishedSpans()[0]?.attributes).toEqual({ 'http.route': '/healthz' });
    const points = counterPoints(
      metricsMemory.getMetrics(),
      'pm.telemetry.attributes_dropped',
      'trace',
    );
    expect(points).toHaveLength(1);
    expect(points[0]?.value).toBe(3);
  });

  it('counts a span that could not be scrubbed, and drops it', async () => {
    const metricsMemory = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
    const meters = createMetrics(config, resourceFromAttributes({}), metricsMemory);
    const spans = new InMemorySpanExporter();
    const exporter = createTraceExporter(config, meters, spans);
    const broken = {
      get name(): string {
        throw new Error('boom');
      },
      status: { code: SpanStatusCode.OK },
    } as unknown as ReadableSpan;
    exporter.export([broken], () => undefined);
    await meters.provider.forceFlush();
    expect(spans.getFinishedSpans()).toEqual([]);
    expect(
      counterPoints(metricsMemory.getMetrics(), 'pm.telemetry.attributes_dropped', 'trace')[0]
        ?.value,
    ).toBe(1);
  });

  describe('pm.telemetry.export_failures', () => {
    const failing = (result: ExportResultCode): SpanExporter => ({
      export: (_spans, callback) => {
        callback({ code: result });
      },
      shutdown: () => Promise.resolve(),
    });
    const throwing: SpanExporter = {
      export: () => {
        throw new Error('inner exploded');
      },
      shutdown: () => Promise.resolve(),
    };

    async function failuresAfter(inner: SpanExporter, spans: ReadableSpan[]) {
      const metricsMemory = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
      const meters = createMetrics(config, resourceFromAttributes({}), metricsMemory);
      createTraceExporter(config, meters, inner).export(spans, () => undefined);
      await meters.provider.forceFlush();
      const points = counterPoints(
        metricsMemory.getMetrics(),
        'pm.telemetry.export_failures',
        'trace',
      );
      // The signal is the only label: nothing about the failure itself leaves with the count.
      for (const point of points) {
        expect(point.attributes).toEqual({ 'pm.telemetry.signal': 'trace' });
      }
      return points;
    }

    const clean = [] as ReadableSpan[];

    it('counts an export that the real exporter reports as FAILED', async () => {
      const points = await failuresAfter(failing(ExportResultCode.FAILED), clean);
      expect(points[0]?.value).toBe(1);
    });

    it('counts an inner exporter that throws', async () => {
      const points = await failuresAfter(throwing, clean);
      expect(points[0]?.value).toBe(1);
    });

    it('counts a span that cannot be scrubbed', async () => {
      const broken = {
        get name(): string {
          throw new Error('boom');
        },
      } as unknown as ReadableSpan;
      const points = await failuresAfter(failing(ExportResultCode.SUCCESS), [broken]);
      expect(points[0]?.value).toBe(1);
    });

    it('does not count a successful export', async () => {
      const points = await failuresAfter(failing(ExportResultCode.SUCCESS), clean);
      expect(points).toEqual([]);
    });
  });
});
