/** The metrics the instrumentation libraries record, as they leave the process. */
import { createRequire } from 'node:module';
import type * as Http from 'node:http';
import type { AddressInfo } from 'node:net';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { AggregationTemporality, InMemoryMetricExporter } from '@opentelemetry/sdk-metrics';
import { ALL_ROUTES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../../config/index.js';
import { buildInstrumentations } from '../instrumentations.js';
import { isRouteTemplate } from '../span-name.js';
import { createMetrics } from './meter-provider.js';
import { routeClassOf } from './route-class.js';

const config = loadConfig({
  DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
  DEPLOYMENT_PROFILE: 'local',
  TELEMETRY_MODE: 'console',
}).telemetry;

async function exportedAfter(act: (http: typeof Http) => Promise<void>) {
  const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
  const { provider } = createMetrics(config, resourceFromAttributes({}), exporter);
  const unregister = registerInstrumentations({
    instrumentations: buildInstrumentations(),
    meterProvider: provider,
  });
  try {
    // Required after registering, so that the instrumentation patches it.
    await act(createRequire(import.meta.url)('node:http') as typeof Http);
    await provider.forceFlush();
  } finally {
    unregister();
  }
  const found = exporter
    .getMetrics()
    .flatMap((batch) => batch.scopeMetrics)
    .flatMap((scope) => scope.metrics);
  await provider.shutdown();
  return new Map(
    found.map((metric) => [metric.descriptor.name, metric.dataPoints.map((p) => p.attributes)]),
  );
}

describe('library metrics as exported', () => {
  it('gives an HTTP request a route class and drops nothing a library adds by design', async () => {
    const metrics = await exportedAfter(async (http) => {
      const server = http.createServer((_request, response) => response.end('ok'));
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      await new Promise<void>((resolve) => {
        http.get(`http://127.0.0.1:${String(port)}/anything/1`, (response) => {
          response.resume().on('end', resolve);
        });
      });
      await new Promise((resolve) => server.close(resolve));
    });

    expect(metrics.get('http.server.request.duration')).toEqual([
      {
        'http.request.method': 'GET',
        'http.response.status_code': 200,
        'http.route': 'unmatched',
        'pm.route.class': 'read',
      },
    ]);
    expect(metrics.has('pm.telemetry.attributes_dropped')).toBe(false);
  });

  it('exports the event loop and heap metrics of the Node runtime', async () => {
    const metrics = await exportedAfter(async () => {
      // The event-loop delay histogram needs a few ticks before it has a value.
      await new Promise((resolve) => setTimeout(resolve, 100));
    });

    for (const name of [
      'nodejs.eventloop.utilization',
      'nodejs.eventloop.delay.p50',
      'nodejs.eventloop.delay.p99',
      'nodejs.eventloop.delay.max',
    ]) {
      expect(metrics.get(name), name).toEqual([{}]);
    }
    expect(metrics.get('v8js.memory.heap.used')).toContainEqual({
      'v8js.heap.space.name': 'old_space',
    });
  });
});

describe('route class', () => {
  it.each([
    ['GET', '/api/projects/:projectId', 'read'],
    ['HEAD', '/api/projects', 'read'],
    ['POST', '/api/projects', 'write'],
    ['DELETE', '/api/projects/:projectId', 'write'],
    ['GET', '/api/projects/:projectId/search', 'search'],
    ['POST', '/api/search', 'search'],
  ])('%s %s is %s', (method, route, expected) => {
    expect(routeClassOf(method, route)).toBe(expected);
  });
});

describe('every contract route can be a metric label and a span name', () => {
  // A segment with a dot reads as a file name and is refused on purpose (ADR-0018 O6).
  const templates = ALL_ROUTES.map((route) => route.path).filter((path) => !path.includes('.'));

  it.each(templates)('%s', (path) => {
    expect(isRouteTemplate(`/api${path}`)).toBe(true);
  });
});
