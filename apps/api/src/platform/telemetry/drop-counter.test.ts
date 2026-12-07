import { type Attributes, SpanStatusCode } from '@opentelemetry/api';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  type ResourceMetrics,
} from '@opentelemetry/sdk-metrics';
import {
  InMemorySpanExporter,
  type ReadableSpan,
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

function droppedPoints(batches: ResourceMetrics[], signal: string): Point[] {
  return batches
    .flatMap((b) => b.scopeMetrics)
    .flatMap((s) => s.metrics)
    .filter((m) => m.descriptor.name === 'pm.telemetry.attributes_dropped')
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
    const points = droppedPoints(metricsMemory.getMetrics(), 'trace');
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
    expect(droppedPoints(metricsMemory.getMetrics(), 'trace')[0]?.value).toBe(1);
  });
});
