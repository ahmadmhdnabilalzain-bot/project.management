import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { AggregationTemporality, InMemoryMetricExporter } from '@opentelemetry/sdk-metrics';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { startFakePostgres } from '../../../../test/support/fake-postgres.js';
import { loadConfig } from '../../../config/index.js';
import { observePool } from './db-pool-metrics.js';
import { createMetrics } from './meter-provider.js';
import { DB_POOL_METER } from './registry.js';

const config = loadConfig({
  DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
  DEPLOYMENT_PROFILE: 'local',
  TELEMETRY_MODE: 'console',
}).telemetry;

function collecting() {
  const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
  const { provider } = createMetrics(config, resourceFromAttributes({}), exporter);
  /** `name{attribute values}` to value, for the latest export. */
  const read = async (): Promise<Record<string, unknown>> => {
    exporter.reset();
    await provider.forceFlush();
    return Object.fromEntries(
      exporter
        .getMetrics()
        .flatMap((batch) => batch.scopeMetrics)
        .flatMap((scope) => scope.metrics)
        .filter((metric) => metric.descriptor.name.startsWith('db.client.connection'))
        .flatMap((metric) =>
          metric.dataPoints.map((point) => [
            `${metric.descriptor.name}{${Object.values(point.attributes).join(',')}}`,
            point.value,
          ]),
        ),
    );
  };
  return { provider, read };
}

describe('connection pool metrics', () => {
  it('shows the requests waiting on an exhausted pool while nothing else happens', async () => {
    const server = await startFakePostgres();
    const pool = new pg.Pool({ connectionString: server.url, max: 1 });
    const { provider, read } = collecting();
    observePool(pool, 'app', provider.getMeter(DB_POOL_METER));

    const held = await pool.connect();
    const waiting = pool.connect();

    expect(await read()).toEqual({
      'db.client.connection.count{app,idle}': 0,
      'db.client.connection.count{app,used}': 1,
      'db.client.connection.max{app}': 1,
      'db.client.connection.pending_requests{app}': 1,
    });
    held.release();
    (await waiting).release();
    expect(await read()).toMatchObject({
      'db.client.connection.count{app,idle}': 1,
      'db.client.connection.pending_requests{app}': 0,
    });
    await pool.end();
    await server.close();
    await provider.shutdown();
  });

  const stub = (waitingCount: number, ending = false) => ({
    totalCount: 2,
    idleCount: 2,
    waitingCount,
    ending,
    options: { max: 5 },
  });

  it('keeps the two pools of one process apart and drops an ended one', async () => {
    const { provider, read } = collecting();
    const meter = provider.getMeter(DB_POOL_METER);
    observePool(stub(1), 'relay', meter);
    observePool(stub(3), 'worker', meter);
    observePool(stub(9, true), 'app', meter);

    const values = await read();

    expect(values).toMatchObject({
      'db.client.connection.pending_requests{relay}': 1,
      'db.client.connection.pending_requests{worker}': 3,
    });
    expect(Object.keys(values).join()).not.toContain('app');
    await provider.shutdown();
  });

  it('exports nothing the pg instrumentation records under the same names', async () => {
    const { provider, read } = collecting();
    provider
      .getMeter('@opentelemetry/instrumentation-pg')
      .createUpDownCounter('db.client.connection.pending_requests')
      .add(7, { 'db.client.connection.pool.name': 'db.internal:5432/pm' });

    expect(await read()).toEqual({});
    await provider.shutdown();
  });
});

/** A pool nobody observes is a saturation nobody sees. Command-line tools export no metrics. */
describe('every pool of a long-running process is observed', () => {
  const src = resolve(import.meta.dirname, '../../..');
  const sources = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .map((file) => ({
      file: relative(src, join(src, file)),
      text: readFileSync(join(src, file), 'utf8'),
    }));
  const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

  it('calls observePool once for each createPool', () => {
    // One-off operator commands, which export no metrics.
    const oneOff = (file: string) =>
      file.includes('/cli/') ||
      file === 'processes/republish-process.ts' ||
      file === 'processes/dead-letters-process.ts';
    const sites = sources.filter(
      ({ file, text }) => !oneOff(file) && text.includes(' = createPool('),
    );

    expect(sites.map(({ file }) => file).sort()).toEqual([
      'platform/database/database.module.ts',
      'processes/relay-process.ts',
      'processes/worker-process.ts',
    ]);
    for (const { file, text } of sites) {
      expect(count(text, /observePool\(/g), file).toBe(count(text, /createPool\(/g));
    }
  });
});
