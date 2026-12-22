import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tablesTouchedByStatements } from './draft-tables.js';
import { readDrafts } from './drafts.js';
import { readJournal, snapshotFileName } from './migration-journal.js';
import type { Snapshot } from './renumber.js';
import { compareToLatestSnapshot } from './snapshot-diff.js';
import { snapshotFromSchema } from './schema-snapshot.js';

/**
 * Runs the real `drizzle-kit generate` (no database needed) against a copy of the real
 * migration folder. Slow (seconds), so the timeout is generous.
 */
const API_DIR = fileURLToPath(new URL('../../../../', import.meta.url));
const REAL_DRIZZLE_DIR = join(API_DIR, 'drizzle');
const REAL_SCHEMA = './src/platform/database/schema/index.ts';
const NEW_ID = '11111111-1111-4111-8111-111111111111';
const TIMEOUT_MS = 180_000;

describe('snapshotFromSchema (real drizzle-kit)', () => {
  let scratch: string;
  let drizzleDir: string;
  let previous: Snapshot;
  let nextIdx: number;
  const schemaDirs: string[] = [];

  /** Writes a schema file inside apps/api (so `drizzle-orm` resolves) and returns its path. */
  const writeSchema = (source: string): string => {
    const folder = mkdtempSync(join(API_DIR, '.schema-snapshot-test-'));
    schemaDirs.push(folder);
    writeFileSync(join(folder, 'schema.ts'), source);
    return `./${folder.slice(API_DIR.length)}/schema.ts`;
  };

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'schema-snapshot-'));
    drizzleDir = join(scratch, 'drizzle');
    cpSync(REAL_DRIZZLE_DIR, drizzleDir, { recursive: true });
    const entries = readJournal(drizzleDir).entries;
    const last = entries[entries.length - 1];
    if (last === undefined) throw new Error('the real journal is empty');
    nextIdx = last.idx + 1;
    previous = JSON.parse(
      readFileSync(join(drizzleDir, 'meta', snapshotFileName(last.idx)), 'utf8'),
    ) as Snapshot;
  });
  afterAll(() => {
    rmSync(scratch, { recursive: true, force: true });
    for (const folder of schemaDirs) rmSync(folder, { recursive: true, force: true });
  });

  it(
    'carries the previous snapshot forward when the TS schema did not change',
    async () => {
      const snapshot = await snapshotFromSchema(
        { apiDir: API_DIR, drizzleDir, schemaPath: REAL_SCHEMA },
        previous,
        { idx: nextIdx, name: 'carry_probe' },
        () => NEW_ID,
      );
      // Tables a waiting draft migration creates or alters are left out (RULINGS section 11); every
      // other table, and everything outside the tables, must still match the latest snapshot.
      const exempt = new Set(
        readDrafts(join(REAL_DRIZZLE_DIR, 'drafts')).flatMap((draft) => [
          ...tablesTouchedByStatements(draft.statements),
        ]),
      );
      expect(snapshot.id).toBe(NEW_ID);
      expect(snapshot.prevId).toBe(previous.id);
      expect(compareToLatestSnapshot(snapshot, previous, exempt)).toEqual([]);
      expect(Object.keys(snapshot).slice(0, 2)).toEqual(['id', 'prevId']);
    },
    TIMEOUT_MS,
  );

  it(
    'takes the snapshot of the TS schema when it changed, chained to the previous one',
    async () => {
      const relative = writeSchema(
        "import { pgTable, uuid } from 'drizzle-orm/pg-core';\nexport * from '../src/platform/database/schema/index';\nexport const probeThing = pgTable('probe_thing', { id: uuid('id').primaryKey() });\n",
      );
      const snapshot = await snapshotFromSchema(
        { apiDir: API_DIR, drizzleDir, schemaPath: relative },
        previous,
        { idx: nextIdx, name: 'change_probe' },
        () => NEW_ID,
      );
      expect(snapshot.id).toBe(NEW_ID);
      expect(snapshot.prevId).toBe(previous.id);
      const tables = Object.keys(snapshot['tables'] as Record<string, unknown>);
      expect(tables).toContain('public.probe_thing');
      expect(tables).toContain('public.attachments');
    },
    TIMEOUT_MS,
  );

  it(
    'does not stop at a rename prompt for a table that a waiting draft alters',
    async () => {
      // A copy whose latest snapshot still has the old column name, and the draft that renames it.
      const renamedDir = join(scratch, 'renamed');
      cpSync(drizzleDir, renamedDir, { recursive: true });
      const stale = structuredClone(previous) as Snapshot & {
        tables: Record<string, { columns: Record<string, { name: string }> }>;
      };
      const columns = stale.tables['public.attachments']?.columns;
      const id = columns?.['id'];
      if (columns === undefined || id === undefined) throw new Error('attachments.id is missing');
      columns['old_id'] = { ...id, name: 'old_id' };
      delete columns['id'];
      writeFileSync(
        join(renamedDir, 'meta', snapshotFileName(nextIdx - 1)),
        JSON.stringify(stale, null, 2),
      );
      mkdirSync(join(renamedDir, 'drafts'), { recursive: true });
      writeFileSync(
        join(renamedDir, 'drafts', 'P-PROBE.sql'),
        'ALTER TABLE "attachments" RENAME COLUMN "old_id" TO "id";',
      );

      const snapshot = await snapshotFromSchema(
        { apiDir: API_DIR, drizzleDir: renamedDir, schemaPath: REAL_SCHEMA },
        stale,
        { idx: nextIdx, name: 'rename_probe' },
        () => NEW_ID,
      );

      const tables = snapshot['tables'] as Record<string, { columns: Record<string, unknown> }>;
      expect(Object.keys(tables['public.attachments']?.columns ?? {})).toContain('id');
      expect(Object.keys(tables['public.attachments']?.columns ?? {})).not.toContain('old_id');
    },
    TIMEOUT_MS,
  );

  it(
    'fails, rather than carrying a stale snapshot, when drizzle-kit exits 0 without writing anything',
    async () => {
      // Replacing the whole schema makes drizzle-kit ask "renamed or created?", which needs a
      // TTY. It prints the error and still exits 0.
      const relative = writeSchema(
        "import { pgTable, uuid } from 'drizzle-orm/pg-core';\nexport const probeThing = pgTable('probe_thing', { id: uuid('id').primaryKey() });\n",
      );
      await expect(
        snapshotFromSchema(
          { apiDir: API_DIR, drizzleDir, schemaPath: relative },
          previous,
          { idx: nextIdx, name: 'prompt_probe' },
          () => NEW_ID,
        ),
      ).rejects.toThrow(/neither wrote a migration nor reported/);
    },
    TIMEOUT_MS,
  );

  it(
    'fails with a clear message, and leaves the folder alone, when drizzle-kit fails',
    async () => {
      await expect(
        snapshotFromSchema(
          { apiDir: API_DIR, drizzleDir, schemaPath: './no/such/schema.ts' },
          previous,
          { idx: nextIdx, name: 'fail_probe' },
          () => NEW_ID,
        ),
      ).rejects.toThrow(/drizzle-kit generate failed/);
    },
    TIMEOUT_MS,
  );
});
