import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { observeOldestDueTimer } from './timer-backlog-gauge.js';

const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
const reader = new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 3_600_000 });
const provider = new MeterProvider({ readers: [reader] });

afterAll(() => provider.shutdown());

async function exportedBy(
  oldestDueSeconds: () => Promise<number>,
  isClosed = () => false,
): Promise<{ values: unknown[]; warn: ReturnType<typeof vi.fn> }> {
  const warn = vi.fn();
  const name = `gauge-${String(Math.random())}`;
  observeOldestDueTimer({ oldestDueSeconds }, isClosed, { warn }, provider.getMeter(name));
  exporter.reset();
  await provider.forceFlush();
  const values = exporter
    .getMetrics()
    .flatMap((resource) => resource.scopeMetrics)
    .filter((scope) => scope.scope.name === name)
    .flatMap((scope) => scope.metrics)
    .flatMap((metric) => metric.dataPoints.map((point) => point.value));
  return { values, warn };
}

describe('the gauge of the oldest due timer', () => {
  it('exports what it reads', async () => {
    await expect(exportedBy(() => Promise.resolve(75))).resolves.toMatchObject({ values: [75] });
  });

  it('exports no value and says so when the read fails', async () => {
    const { values, warn } = await exportedBy(() => Promise.reject(new Error('refused')));

    expect(values).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'workflow.timer_gauge_failed' }),
      expect.any(String),
    );
  });

  it('reads nothing once the pool is closing', async () => {
    const read = vi.fn(() => Promise.resolve(1));

    await expect(exportedBy(read, () => true)).resolves.toMatchObject({ values: [] });
    expect(read).not.toHaveBeenCalled();
  });
});
