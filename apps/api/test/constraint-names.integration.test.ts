import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readDrafts } from '../src/platform/database/migrations/drafts.js';
import {
  readJournal,
  snapshotFileName,
} from '../src/platform/database/migrations/migration-journal.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';

/**
 * drizzle-kit writes its next `DROP CONSTRAINT` or `DROP INDEX` from the names in the latest
 * snapshot, so every one of them has to be the name the migrated database really has.
 */
const DRIZZLE = fileURLToPath(new URL('../drizzle/', import.meta.url));
const NAMED = [
  'indexes',
  'foreignKeys',
  'compositePrimaryKeys',
  'uniqueConstraints',
  'checkConstraints',
] as const;
type SnapshotTable = { readonly name: string } & Record<
  (typeof NAMED)[number],
  Record<string, unknown>
>;

/** Names and tables a waiting draft removes or renames: the snapshot learns of them at the merge. */
const LEAVING =
  /(?:DROP\s+(?:CONSTRAINT|INDEX|TABLE)(?:\s+IF\s+EXISTS)?|RENAME\s+CONSTRAINT)\s+"?(\w+)"?/gi;

function snapshotNames(): string[] {
  const last = readJournal(DRIZZLE).entries.at(-1);
  if (last === undefined) throw new Error('the journal is empty');
  const file = join(DRIZZLE, 'meta', snapshotFileName(last.idx));
  const { tables } = JSON.parse(readFileSync(file, 'utf8')) as {
    tables: Record<string, SnapshotTable>;
  };
  const leaving = new Set(
    readDrafts(join(DRIZZLE, 'drafts'))
      .flatMap((draft) => draft.statements)
      .flatMap((statement) => [...statement.matchAll(LEAVING)].map((match) => match[1])),
  );
  return Object.values(tables).flatMap((table) =>
    leaving.has(table.name)
      ? []
      : NAMED.flatMap((kind) => Object.keys(table[kind]))
          .filter((name) => !leaving.has(name))
          .map((name) => `${table.name}.${name}`),
  );
}

let fixture: MigratedPostgres;

beforeAll(async () => {
  fixture = await startMigratedPostgres();
});

afterAll(async () => {
  await fixture.stop();
});

describe('the constraint and index names of the latest snapshot', () => {
  it('exist under the same name in the migrated database', async () => {
    const { rows } = await fixture.adminPool.query<{ name: string }>(
      `select t.relname || '.' || c.conname as name
         from pg_constraint c join pg_class t on t.oid = c.conrelid
        where t.relnamespace = 'public'::regnamespace
       union
       select tablename || '.' || indexname from pg_indexes where schemaname = 'public'`,
    );
    const inDatabase = new Set(rows.map((row) => row.name));
    const expected = snapshotNames();

    expect(expected.length).toBeGreaterThan(100);
    // PostgreSQL cuts a name at 63 bytes.
    const cut = (name: string) => {
      const [table = '', object = ''] = name.split('.');
      return `${table}.${object.slice(0, 63)}`;
    };
    expect(expected.filter((name) => !inDatabase.has(cut(name)))).toEqual([]);
  });
});
