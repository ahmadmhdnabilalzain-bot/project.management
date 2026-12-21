import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readDrafts } from './migrations/drafts.js';
import { checkJournal, type JournalEntry } from './migrations/migration-journal.js';

/**
 * The migration journal is what drizzle's migrator trusts, and it applies a
 * migration only if its `when` is greater than the last one applied. A wrong
 * `when`, a gap in `idx` or a file missing from the journal is silently
 * skipped on a database that already ran later migrations, so the shape is
 * checked here, in the unit run, before any database is involved.
 */
const DRIZZLE_DIR = fileURLToPath(new URL('../../../drizzle/', import.meta.url));

const journal = JSON.parse(readFileSync(`${DRIZZLE_DIR}meta/_journal.json`, 'utf8')) as {
  entries: JournalEntry[];
};
const sqlFiles = readdirSync(DRIZZLE_DIR).filter((name) => name.endsWith('.sql'));
const snapshotFiles = readdirSync(`${DRIZZLE_DIR}meta/`).filter((name) =>
  name.endsWith('_snapshot.json'),
);

describe('drizzle migration journal', () => {
  it('lists every migration once, in order, with files for each', () => {
    expect(journal.entries.length).toBeGreaterThan(0);
    expect(checkJournal(journal.entries, sqlFiles, snapshotFiles)).toEqual([]);
  });

  it('chains each snapshot to the previous one', () => {
    const ids = journal.entries.map((entry) => {
      const prefix = String(entry.idx).padStart(4, '0');
      const snapshot = JSON.parse(
        readFileSync(`${DRIZZLE_DIR}meta/${prefix}_snapshot.json`, 'utf8'),
      ) as {
        id: string;
        prevId: string;
      };
      return snapshot;
    });
    ids.slice(1).forEach((snapshot, position) => {
      expect(snapshot.prevId, `snapshot ${String(position + 1)} prevId`).toBe(ids[position]?.id);
    });
  });
});

describe('draft migrations', () => {
  it('holds only slice-id named drafts (and the README)', () => {
    // readDrafts throws on any other file, so this fails with the offending name.
    expect(() => readDrafts(`${DRIZZLE_DIR}drafts`)).not.toThrow();
  });
});

describe('checkJournal (the checker itself)', () => {
  const ok: JournalEntry[] = [
    { idx: 0, tag: '0000_a', when: 10 },
    { idx: 1, tag: '0001_b', when: 20 },
  ];
  const first: JournalEntry = { idx: 0, tag: '0000_a', when: 10 };
  const files = ['0000_a.sql', '0001_b.sql'];
  const snaps = ['0000_snapshot.json', '0001_snapshot.json'];

  it('accepts a consistent journal', () => {
    expect(checkJournal(ok, files, snaps)).toEqual([]);
  });

  it.each([
    [
      'a gap in idx',
      [first, { idx: 2, tag: '0002_b', when: 20 }],
      ['0000_a.sql', '0002_b.sql'],
      ['0000_snapshot.json', '0002_snapshot.json'],
      /idx must run/,
    ],
    [
      'a tag with the wrong prefix',
      [first, { idx: 1, tag: '0008_b', when: 20 }],
      ['0000_a.sql', '0008_b.sql'],
      snaps,
      /must start with/,
    ],
    [
      'when out of order',
      [
        { idx: 0, tag: '0000_a', when: 20 },
        { idx: 1, tag: '0001_b', when: 10 },
      ],
      files,
      snaps,
      /must be greater/,
    ],
    [
      'an equal when',
      [first, { idx: 1, tag: '0001_b', when: 10 }],
      files,
      snaps,
      /must be greater/,
    ],
    [
      'a SQL file missing from the journal',
      ok,
      [...files, '0002_c.sql'],
      snaps,
      /not in the journal/,
    ],
    ['a journal tag without a SQL file', ok, ['0000_a.sql'], snaps, /has no SQL file/],
    ['a journal tag without a snapshot', ok, files, ['0000_snapshot.json'], /_snapshot.json/],
  ])('rejects %s', (_name, entries, sql, snapshots, message) => {
    expect(checkJournal(entries, sql, snapshots).join('\n')).toMatch(message);
  });
});
