/**
 * Span names of the libraries that do not name a span `{METHOD} {template}` (ADR-0018 Amendment 4).
 * A closed list per instrumentation scope: the result is made of our own constants only, never of
 * text the library took from a statement, a function or a connection.
 */
import { DB_OPERATIONS } from './metrics/label-sets.js';

export interface LibrarySpanName {
  readonly name: string;
  /** `db.operation.name` of a database span. */
  readonly operation?: string;
}

/** `pg.query:<first word of the statement, or the statement's name> <database>`. */
const PG_QUERY = /^pg\.query:([A-Z]+)(?=\s|$)/;

/**
 * `@fastify/otel` names a hook or handler span `<kind> - <function name>`. Only the kind is kept:
 * the function name can be a plugin's file path. The longer kinds come first.
 */
const FASTIFY_KINDS = [
  'notFoundHandler - preValidation',
  'notFoundHandler - preHandler',
  'notFoundHandler',
  'handler',
  'onRequest',
  'preParsing',
  'preValidation',
  'preHandler',
  'preSerialization',
  'onSend',
  'onResponse',
  'onError',
] as const;

function pgName(name: string): LibrarySpanName | undefined {
  const word = PG_QUERY.exec(name)?.[1];
  const operation = DB_OPERATIONS.find((known) => known === word);
  return operation === undefined ? undefined : { name: `pg.query:${operation}`, operation };
}

function fastifyName(name: string): LibrarySpanName | undefined {
  if (name === 'request') {
    return { name: 'request' };
  }
  const kind = FASTIFY_KINDS.find((known) => name.startsWith(`${known} - `));
  return kind === undefined ? undefined : { name: kind };
}

const BY_SCOPE: ReadonlyMap<string, (name: string) => LibrarySpanName | undefined> = new Map([
  ['@opentelemetry/instrumentation-pg', pgName],
  ['@fastify/otel', fastifyName],
]);

/** The name to export for a span of a listed library, or `undefined` for every other span. */
export function librarySpanName(scope: string, name: string): LibrarySpanName | undefined {
  return BY_SCOPE.get(scope)?.(name);
}
