import type { Attributes, Meter } from '@opentelemetry/api';
import { ExportResultCode } from '@opentelemetry/core';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
  type PushMetricExporter,
  type ResourceMetrics,
} from '@opentelemetry/sdk-metrics';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../../config/index.js';
import { createCounter, createGauge, createHistogram } from './instruments.js';
import { createMetrics } from './meter-provider.js';
import { METRIC_REGISTRY } from './registry.js';
import { ScrubbingMetricExporter } from './metric-scrubber.js';
import { buildMetricViews } from './views.js';

const config = loadConfig({
  DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
  DEPLOYMENT_PROFILE: 'local',
  TELEMETRY_MODE: 'console',
}).telemetry;

function harness(drops?: number[]) {
  const memory = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
  const metrics = createMetrics(config, resourceFromAttributes({}), memory);
  return { memory, metrics, drops };
}

async function collect(metrics: ReturnType<typeof createMetrics>, memory: InMemoryMetricExporter) {
  await metrics.provider.forceFlush();
  return memory.getMetrics();
}

interface Point {
  readonly attributes: Attributes;
  readonly value: unknown;
}

function points(batches: ResourceMetrics[], name: string): Point[] {
  return batches
    .flatMap((batch) => batch.scopeMetrics)
    .flatMap((scope) => scope.metrics)
    .filter((metric) => metric.descriptor.name === name)
    .flatMap((metric): Point[] => metric.dataPoints);
}

/** A distinct route template per number, spelled in letters: digit runs are refused as ids. */
const syntheticRoute = (i: number): string =>
  `/v1/r-${String(i).replaceAll(/\d/g, (digit) => 'abcdefghij'.charAt(Number(digit)))}`;

describe('metric views and scrubbing exporter (ADR-0018 O6 layer 3, O8)', () => {
  it('keeps declared attributes with valid values and drops the rest, counting the drops', async () => {
    const { memory, metrics } = harness();
    const meter = metrics.provider.getMeter('test');
    const duration = createHistogram(meter, 'http.server.request.duration');
    duration.record(0.25, {
      'http.request.method': 'GET',
      'http.route': '/v1/projects/{projectId}',
      'http.response.status_code': 200,
      'pm.route.class': 'read',
    });
    // Not allowed by the type; this is what a careless caller or a library could still pass.
    meter.createHistogram('http.server.request.duration').record(1, {
      'http.request.method': 'GET',
      'user.id': 'CANARYuser',
      'pm.route.class': 'admin',
    });
    const batches = await collect(metrics, memory);
    const attributes = points(batches, 'http.server.request.duration').map((p) => p.attributes);
    expect(JSON.stringify(attributes)).not.toContain('CANARY');
    expect(JSON.stringify(attributes)).not.toContain('admin');
    expect(attributes).toContainEqual({
      'http.request.method': 'GET',
      'http.route': '/v1/projects/{projectId}',
      'http.response.status_code': 200,
      'pm.route.class': 'read',
    });
    const dropped = points(batches, 'pm.telemetry.attributes_dropped');
    expect(dropped.length).toBeGreaterThan(0);
    expect(dropped[0]?.attributes).toEqual({ 'pm.telemetry.signal': 'metric' });
    expect(dropped[0]?.value).toBeGreaterThanOrEqual(2);
  });

  it('removes a metric whose name is not registered, at the exporter', async () => {
    const { memory, metrics } = harness();
    const meter = metrics.provider.getMeter('lib');
    meter.createCounter('some.library.counter').add(1, { 'user.email': 'CANARY@example.test' });
    createCounter(meter, 'pm.auth.failures').add(1, {});
    const batches = await collect(metrics, memory);
    const names = batches.flatMap((b) =>
      b.scopeMetrics.flatMap((s) => s.metrics.map((m) => m.descriptor.name)),
    );
    expect(names).toContain('pm.auth.failures');
    expect(names).not.toContain('some.library.counter');
    expect(JSON.stringify(batches)).not.toContain('CANARY');
  });

  it('applies the HTTP histogram buckets and a 5,000 series bound', async () => {
    const { memory, metrics } = harness();
    const duration = createHistogram(
      metrics.provider.getMeter('t'),
      'http.server.request.duration',
    );
    for (let i = 0; i < 5_500; i += 1) {
      duration.record(0.1, {
        'http.request.method': 'GET',
        'http.route': syntheticRoute(i),
        'http.response.status_code': 200,
        'pm.route.class': 'read',
      });
    }
    const batches = await collect(metrics, memory);
    const found = points(batches, 'http.server.request.duration');
    expect(found.length).toBeGreaterThan(4_900);
    expect(found.length).toBeLessThanOrEqual(5_001);
    expect(found.some((p) => 'otel.metric.overflow' in p.attributes)).toBe(true);
  });

  it('exports gauges through the factory', async () => {
    const { memory, metrics } = harness();
    createGauge(metrics.provider.getMeter('t'), 'bullmq_job_count', (result) => {
      result.observe(3, { 'pm.queue': 'notifications', 'pm.state': 'wait' });
    });
    const batches = await collect(metrics, memory);
    expect(points(batches, 'bullmq_job_count')[0]?.attributes).toEqual({
      'pm.queue': 'notifications',
      'pm.state': 'wait',
    });
  });

  it('refuses undeclared attributes and unlisted values at compile time', () => {
    // Never called: this body exists to be type-checked. A failed expectation is a compile error.
    const typeChecks = (meter: Meter): void => {
      const email = createCounter(meter, 'pm.email.send.count');
      email.add(1, { 'pm.email.outcome': 'accepted' });
      // @ts-expect-error a value outside the closed set
      email.add(1, { 'pm.email.outcome': 'bounced' });
      // @ts-expect-error an attribute the metric does not declare
      email.add(1, { 'pm.email.outcome': 'accepted', 'user.id': 'x' });
      // @ts-expect-error a metric that is not in the registry
      createCounter(meter, 'made.up.metric');
      // @ts-expect-error a histogram name cannot be used for a counter
      createCounter(meter, 'pm.email.send.duration');
    };
    expect(typeof typeChecks).toBe('function');
  });

  it('drops a batch it cannot scrub, and surfaces the failure', () => {
    const memory = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
    const reports: unknown[] = [];
    const exporter = new ScrubbingMetricExporter(memory, undefined, (error) => reports.push(error));
    const broken = {
      get scopeMetrics(): never {
        throw new Error('boom');
      },
    } as unknown as ResourceMetrics;
    let code: number | undefined;
    exporter.export(broken, (result) => {
      code = result.code;
    });
    expect(code).toBe(1);
    expect(memory.getMetrics()).toEqual([]);
    expect(reports).toHaveLength(1);
  });

  it('calls back FAILED and reports when the inner exporter throws synchronously', () => {
    const inner: PushMetricExporter = {
      export: () => {
        throw new Error('inner exploded');
      },
      forceFlush: () => Promise.resolve(),
      shutdown: () => Promise.resolve(),
    };
    const reports: unknown[] = [];
    let code: number | undefined;
    new ScrubbingMetricExporter(inner, undefined, (error) => reports.push(error)).export(
      { resource: resourceFromAttributes({}), scopeMetrics: [] },
      (result) => {
        code = result.code;
      },
    );
    expect(code).toBe(1);
    expect(reports).toHaveLength(1);
  });

  it('replaces an instrumentation scope that could carry data', async () => {
    const { memory, metrics } = harness();
    createCounter(
      metrics.provider.getMeter('CANARYscope@example.test', 'CANARYver 1'),
      'pm.auth.failures',
    ).add(1, {});
    const batches = await collect(metrics, memory);
    expect(JSON.stringify(batches.map((b) => b.scopeMetrics.map((s) => s.scope)))).not.toContain(
      'CANARY',
    );
  });

  it('counts a failed metric export in pm.telemetry.export_failures{metric}', async () => {
    const batches: ResourceMetrics[] = [];
    let calls = 0;
    const flaky: PushMetricExporter = {
      export: (batch, callback) => {
        batches.push(batch);
        calls += 1;
        callback({ code: calls === 1 ? ExportResultCode.FAILED : ExportResultCode.SUCCESS });
      },
      forceFlush: () => Promise.resolve(),
      shutdown: () => Promise.resolve(),
    };
    const metrics = createMetrics(config, resourceFromAttributes({}), flaky);
    createCounter(metrics.provider.getMeter('t'), 'pm.auth.failures').add(1, {});
    await metrics.provider.forceFlush(); // fails
    await metrics.provider.forceFlush(); // carries the failure counter
    const found = points(batches, 'pm.telemetry.export_failures');
    expect(found[0]?.attributes).toEqual({ 'pm.telemetry.signal': 'metric' });
    expect(found[0]?.value).toBe(1);
  });

  it('the views alone already remove undeclared attributes and cap the series (layer 1)', async () => {
    const memory = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
    const provider = new MeterProvider({
      readers: [
        new PeriodicExportingMetricReader({ exporter: memory, exportIntervalMillis: 60_000 }),
      ],
      views: buildMetricViews(),
    });
    const meter = provider.getMeter('t');
    meter.createCounter('pm.auth.failures').add(1, { 'user.id': 'CANARYview' });
    for (let i = 0; i < 5_500; i += 1) {
      meter
        .createHistogram('http.server.request.duration')
        .record(0.1, { 'http.route': syntheticRoute(i) });
    }
    await provider.forceFlush();
    const batches = memory.getMetrics();
    expect(JSON.stringify(batches)).not.toContain('CANARYview');
    const series = points(batches, 'http.server.request.duration').length;
    expect(series).toBeGreaterThan(4_900);
    expect(series).toBeLessThanOrEqual(5_001);
  });

  it('the exporter alone removes undeclared attributes and unregistered metrics (layer 2)', async () => {
    const memory = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
    const provider = new MeterProvider({
      readers: [
        new PeriodicExportingMetricReader({
          exporter: new ScrubbingMetricExporter(memory),
          exportIntervalMillis: 60_000,
        }),
      ],
    });
    const meter = provider.getMeter('t');
    meter.createCounter('pm.auth.failures').add(1, { 'user.id': 'CANARYexporter' });
    meter.createCounter('other.counter').add(1);
    await provider.forceFlush();
    const batches = memory.getMetrics();
    expect(JSON.stringify(batches)).not.toContain('CANARYexporter');
    expect(points(batches, 'other.counter')).toEqual([]);
    expect(points(batches, 'pm.auth.failures')).toHaveLength(1);
  });

  it('builds one view per registered metric', () => {
    // One per registered metric, and one that discards the pg instrumentation's pool counters.
    expect(buildMetricViews()).toHaveLength(Object.keys(METRIC_REGISTRY).length + 1);
  });
});
