import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EVENT_CONTRACTS } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { defineConsumer } from '../../events/consumers/define-consumer.js';
import {
  CLOSED_VALUES,
  CONSUMER_FAILURE_REASONS,
  isValidMetricValue,
  METRIC_REGISTRY,
  PM_REASONS,
  REGISTRY_CHECKS,
  RELAY_PAUSE_REASONS,
  VALUE_PATTERNS,
} from './registry.js';

const ADR_PATH = resolve(
  import.meta.dirname,
  '../../../../../../docs/decisions/0018-observability.md',
);

interface AdrRow {
  readonly names: string[];
  readonly attributes: string[];
}

/** Rows of the "Declared attribute list of every metric" table in ADR-0018 O8. */
function adrRows(): AdrRow[] {
  const text = readFileSync(ADR_PATH, 'utf8');
  const start = text.indexOf('| Metric | Declared attributes | Series bound |');
  if (start === -1) {
    throw new Error('ADR-0018 declared attribute list for metrics not found');
  }
  const rows: AdrRow[] = [];
  for (const line of text.slice(start).split('\n').slice(2)) {
    if (!line.startsWith('|')) {
      break;
    }
    const [, metric = '', attributes = ''] = line.split('|');
    const tokens = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? '');
    rows.push({
      names: tokens(metric).filter((name) => !name.endsWith('.*')),
      // Attribute keys all contain a dot; the values in brackets (`memory`) do not.
      attributes: tokens(attributes).filter((token) => token.includes('.')),
    });
  }
  return rows;
}

describe('metric registry matches ADR-0018 O8 (drift test)', () => {
  it('lists the same metrics, each with the same declared attributes', () => {
    const fromAdr = new Map<string, string[]>();
    for (const row of adrRows()) {
      for (const name of row.names) {
        fromAdr.set(name, [...row.attributes].sort());
      }
    }
    const fromCode = new Map(
      Object.entries(METRIC_REGISTRY).map(([name, def]) => [name, [...def.attributes].sort()]),
    );
    expect([...fromCode.keys()].sort()).toEqual([...fromAdr.keys()].sort());
    for (const [name, attributes] of fromAdr) {
      expect(fromCode.get(name), name).toEqual(attributes);
    }
  });

  it('gives http.server.request.duration the SLO buckets and a 5,000 series bound', () => {
    const definition = METRIC_REGISTRY['http.server.request.duration'];
    expect(definition.seriesLimit).toBe(5_000);
    for (const threshold of [0.3, 0.6, 0.8]) {
      expect(definition.boundaries).toContain(threshold);
    }
  });

  it('gives every attribute a closed set or a pattern, and no metric a free-text label', () => {
    const known = new Set<string>([
      ...Object.keys(CLOSED_VALUES),
      ...Object.keys(VALUE_PATTERNS),
      ...Object.keys(REGISTRY_CHECKS),
      'http.response.status_code',
    ]);
    for (const [name, def] of Object.entries(METRIC_REGISTRY)) {
      for (const attribute of def.attributes) {
        expect(known.has(attribute), `${name}: ${attribute}`).toBe(true);
      }
    }
  });
});

describe('pm.reason is a closed set (ADR-0018 T14)', () => {
  it('is exactly the eleven consumer failure reasons plus the two relay pause reasons', () => {
    expect([...PM_REASONS].sort()).toEqual(
      [
        'HANDLER_RETRYABLE',
        'HANDLER_NON_RETRYABLE',
        'EVENT_CONTRACT_INVALID',
        'INVALID_ENVELOPE_SIGNATURE',
        'ENVELOPE_CONSUMER_MISMATCH',
        'ENVELOPE_TOO_OLD',
        'UNKNOWN_EVENT_VERSION',
        'ORDER_GAP',
        'DB_UNAVAILABLE',
        'VALKEY_UNAVAILABLE',
        'TENANT_GONE',
        'memory',
        'queue_depth',
      ].sort(),
    );
    expect(CONSUMER_FAILURE_REASONS).toHaveLength(11);
    expect(RELAY_PAUSE_REASONS).toHaveLength(2);
  });

  it('rejects any other value at run time', () => {
    expect(isValidMetricValue('pm.reason', 'ORDER_GAP')).toBe(true);
    expect(isValidMetricValue('pm.reason', 'order_gap')).toBe(false);
    expect(isValidMetricValue('pm.reason', 'something else')).toBe(false);
  });
});

describe('labels closed by registries on main (leader ruling on #160)', () => {
  it('accepts a consumer name only after defineConsumer declared it', () => {
    const name = 'metrics.label-test';
    expect(isValidMetricValue('pm.consumer', name)).toBe(false);
    defineConsumer({
      name,
      module: 'workflow',
      subscribes: ['workflow.closed.v1'],
      ordering: 'none',
      runAs: { originalActor: true },
      handler: () => Promise.resolve(),
    });
    expect(isValidMetricValue('pm.consumer', name)).toBe(true);
  });

  it('does not record a consumer whose declaration was rejected', () => {
    const name = 'metrics.rejected-test';
    expect(() =>
      defineConsumer({
        name,
        module: 'workflow',
        subscribes: ['no.such.event.v1'],
        ordering: 'none',
        runAs: { originalActor: true },
        handler: () => Promise.resolve(),
      }),
    ).toThrow();
    expect(isValidMetricValue('pm.consumer', name)).toBe(false);
  });

  it('accepts exactly the registered event contract types', () => {
    for (const contract of EVENT_CONTRACTS) {
      expect(isValidMetricValue('pm.event.type', contract.type)).toBe(true);
    }
    expect(isValidMetricValue('pm.event.type', 'workflow.closed.v2')).toBe(false);
  });
});

describe('value validation', () => {
  it.each([
    ['http.request.method', 'GET', true],
    ['http.request.method', 'BREW', false],
    ['http.response.status_code', 200, true],
    ['http.response.status_code', 99, false],
    ['http.response.status_code', '200', false],
    ['http.route', '/v1/projects/{projectId}', true],
    ['http.route', 'unmatched', true],
    ['http.route', '/v1/projects/42 OR 1=1', false],
    ['http.route', '/api/things/:id', true],
    ['http.route', '/api/files/*', true],
    ['http.route', '/', true],
    ['http.route', '/v1/projects/0b6f1c2e-8d4a-4f3b-9c1e-2a7d5e6f7a81/steps', false],
    ['http.route', '/v1/projects/42/files', false],
    ['http.route', '/v1/files/report.pdf', false],
    ['http.route', '/v1/Admin/users', false],
    ['http.route', 'v1/projects', false],
    ['pm.queue', 'notifications', true],
    ['pm.queue', 'events.relay-1', true],
    ['pm.queue', 'Queue 1; x', false],
    ['pm.queue', 'UPPERCASE', false],
    ['pm.queue', `a${'b'.repeat(64)}`, false],
    ['pm.queue', `a${'b'.repeat(63)}`, true],
    ['pm.route.class', 'read', true],
    ['pm.route.class', 'admin', false],
    ['pm.tenant.bucket', 'a', true],
    ['pm.tenant.bucket', 'aa', false],
    ['pm.tenant.bucket', 'g', false],
    ['pm.db.error.class', '23', true],
    ['pm.db.error.class', '23505', false],
    ['pm.event.type', 'workflow.closed.v1', true],
    ['pm.event.type', 'document.approved.v1', false],
    ['pm.event.type', 'free text', false],
    ['pm.consumer', 'CANARY person@example.test', false],
    ['pm.consumer', 'never.declared', false],
    ['db.operation.name', 'SELECT', true],
    ['db.operation.name', 'select', false],
    ['db.operation.name', 'DROP', false],
    ['db.operation.name', 'SELECT * FROM workers', false],
    ['db.collection.name', 'workers', true],
    ['db.collection.name', 'workers; drop', false],
    ['pm.outcome', 'applied', true],
    ['pm.state', 'wait', true],
    ['pm.state', 'completed', false],
    ['unknown.key', 'x', false],
  ])('%s = %j -> %s', (key, value, expected) => {
    expect(isValidMetricValue(key, value)).toBe(expected);
  });
});
