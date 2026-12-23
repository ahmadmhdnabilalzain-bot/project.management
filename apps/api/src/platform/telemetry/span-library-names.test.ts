/**
 * Span names as the installed libraries really produce them: the pg instrumentation's own span
 * builder is called, so an upgrade that renames a span fails here (ADR-0018 Amendment 4).
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Tracer } from '@opentelemetry/api';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { describe, expect, it } from 'vitest';
import { ScrubbingSpanExporter } from './span-scrubber.js';

const PG_SCOPE = '@opentelemetry/instrumentation-pg';

interface PgUtils {
  handleConfigQuery(
    this: { connectionParameters: object },
    tracer: Tracer,
    config: object,
    query?: { text: string; values?: unknown[]; name?: string },
  ): { end(): void };
}

const require = createRequire(import.meta.url);
const pgUtils = require(join(dirname(require.resolve(PG_SCOPE)), 'utils.cjs')) as PgUtils;

function exportPgSpan(query?: { text: string; name?: string }, scope = PG_SCOPE) {
  const memory = new InMemorySpanExporter();
  const provider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter: new ScrubbingSpanExporter(memory) })],
  });
  pgUtils.handleConfigQuery
    .call(
      { connectionParameters: { database: 'canarydb', host: 'db.internal', port: 5432 } },
      provider.getTracer(scope),
      {},
      query === undefined ? undefined : { ...query, values: ['CANARYvalue'] },
    )
    .end();
  const [span] = memory.getFinishedSpans();
  if (span === undefined) {
    throw new Error('no span recorded');
  }
  return span;
}

describe('database span names', () => {
  it.each([
    ['select "id" from "canary_table" where "name" = $1', 'SELECT'],
    ['insert into "canary_table" ("id") values ($1)', 'INSERT'],
    ['update "canary_table" set "name" = $1', 'UPDATE'],
    ['delete from "canary_table"', 'DELETE'],
    ['with canary as (select 1) select * from canary', 'WITH'],
    ['begin', 'BEGIN'],
    ['commit;', 'COMMIT'],
    ['rollback', 'ROLLBACK'],
    ['savepoint canary', 'SAVEPOINT'],
    ['release savepoint canary', 'RELEASE'],
    ['set local canary.tenant = $1', 'SET'],
    ['select\n  "canary_column"\nfrom "canary_table"', 'SELECT'],
  ])('tells %j apart', (text, operation) => {
    const span = exportPgSpan({ text });
    expect(span.name).toBe(`pg.query:${operation}`);
    expect(span.attributes['db.operation.name']).toBe(operation);
    expect(span.attributes['db.system.name']).toBe('postgresql');
    const exported = JSON.stringify([span.name, span.attributes]);
    expect(exported.toLowerCase()).not.toContain('canary');
  });

  it('takes the operation from a named statement only when it is on the list', () => {
    expect(exportPgSpan({ name: 'canary-statement', text: 'select 1' }).name).toBe(
      '_OTHER unmatched',
    );
  });

  it.each([
    ['an unknown statement', { text: 'canaryverb from somewhere' }],
    ['a word that only starts like an operation', { text: 'selectcanary 1' }],
    ['a comment first', { text: '/* canary */ select 1' }],
    ['no query at all', undefined],
  ])('keeps %s unmatched', (_name, query) => {
    const span = exportPgSpan(query);
    expect(span.name).toBe('_OTHER unmatched');
    expect(span.attributes['db.operation.name']).toBeUndefined();
  });

  it('reads a pg name from the pg scope only', () => {
    expect(exportPgSpan({ text: 'select 1' }, 'pm.other').name).toBe('_OTHER unmatched');
  });
});
