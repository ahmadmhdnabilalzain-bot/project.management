import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkJournal, readJournal, serialiseJournal, type Journal } from './migration-journal.js';
import {
  defaultMigrationName,
  RenumberRefusal,
  renumberDraft,
  type RenumberDeps,
  type Snapshot,
} from './renumber.js';

const NEW_ID = '00000000-0000-4000-8000-00000000abcd';
const DRAFT_SQL = 'CREATE TABLE "m02_thing" (id uuid);\n';

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value, null, 2));
}

/** A tiny but valid drizzle folder: two migrations, two snapshots, one draft. */
function makeFolder(root: string): string {
  const dir = join(root, 'drizzle');
  mkdirSync(join(dir, 'meta'), { recursive: true });
  mkdirSync(join(dir, 'drafts'));
  const journal: Journal = {
    version: '7',
    dialect: 'postgresql',
    entries: [
      { idx: 0, version: '7', when: 1000, tag: '0000_init', breakpoints: true },
      { idx: 1, version: '7', when: 2000, tag: '0001_second', breakpoints: true },
    ],
  };
  writeFileSync(join(dir, 'meta', '_journal.json'), serialiseJournal(journal));
  writeFileSync(join(dir, '0000_init.sql'), 'select 0;\n');
  writeFileSync(join(dir, '0001_second.sql'), 'select 1;\n');
  writeJson(join(dir, 'meta', '0000_snapshot.json'), { id: 'id-0', prevId: '0000', tables: {} });
  writeJson(join(dir, 'meta', '0001_snapshot.json'), { id: 'id-1', prevId: 'id-0', tables: {} });
  writeFileSync(join(dir, 'drafts', 'M02-4a.sql'), DRAFT_SQL);
  writeFileSync(join(dir, 'drafts', 'README.md'), '# drafts\n');
  return dir;
}

function snapshotOf(dir: string): string[] {
  const walk = (folder: string): string[] =>
    readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? walk(join(folder, entry.name))
        : [`${join(folder, entry.name)}=${readFileSync(join(folder, entry.name), 'utf8')}`],
    );
  return walk(dir).sort();
}

describe('renumberDraft', () => {
  let root: string;
  let dir: string;
  let clean: boolean;
  const calls: { previous: Snapshot; next: { idx: number; name: string } }[] = [];

  const deps = (): RenumberDeps => ({
    drizzleDir: dir,
    isTreeClean: () => Promise.resolve(clean),
    snapshotFor: (previous, next) => {
      calls.push({ previous, next });
      return Promise.resolve({ id: NEW_ID, prevId: previous.id, tables: { carried: true } });
    },
  });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'renumber-'));
    dir = makeFolder(root);
    clean = true;
    calls.length = 0;
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('moves the draft to the next number, appends the journal entry and writes the snapshot', async () => {
    const result = await renumberDraft(deps(), 'M02-4a');

    expect(result.status).toBe('renumbered');
    expect(result.tag).toBe('0002_m02_4a');
    expect(existsSync(join(dir, 'drafts', 'M02-4a.sql'))).toBe(false);
    expect(readFileSync(join(dir, '0002_m02_4a.sql'), 'utf8')).toBe(DRAFT_SQL);
    expect(existsSync(join(dir, 'drafts', 'README.md'))).toBe(true);

    const journal = readJournal(dir);
    expect(journal.entries.at(-1)).toEqual({
      idx: 2,
      version: '7',
      when: 2001,
      tag: '0002_m02_4a',
      breakpoints: true,
    });
    const snapshot = JSON.parse(
      readFileSync(join(dir, 'meta', '0002_snapshot.json'), 'utf8'),
    ) as Snapshot;
    expect(snapshot).toMatchObject({ id: NEW_ID, prevId: 'id-1' });
    expect(calls).toEqual([
      {
        previous: expect.objectContaining({ id: 'id-1' }) as Snapshot,
        next: { idx: 2, name: 'm02_4a' },
      },
    ]);
  });

  it('leaves a folder the journal checker accepts, with the journal byte-format drizzle-kit uses', async () => {
    await renumberDraft(deps(), 'M02-4a');
    const entries = readJournal(dir).entries;
    expect(
      checkJournal(
        entries,
        readdirSync(dir).filter((name) => name.endsWith('.sql')),
        readdirSync(join(dir, 'meta')),
      ),
    ).toEqual([]);
    const raw = readFileSync(join(dir, 'meta', '_journal.json'), 'utf8');
    expect(raw).toBe(serialiseJournal(JSON.parse(raw) as Journal));
    expect(raw.endsWith('\n')).toBe(false);
  });

  it('prints exactly what it changed', async () => {
    const { changes } = await renumberDraft(deps(), 'M02-4a');
    expect(changes).toEqual([
      'moved   drafts/M02-4a.sql -> 0002_m02_4a.sql',
      `wrote   meta/0002_snapshot.json (id ${NEW_ID}, prevId id-1)`,
      'updated meta/_journal.json: idx 2, tag 0002_m02_4a, when 2001 (previous 2000 + 1)',
    ]);
  });

  it('is idempotent: a second run changes nothing and says so', async () => {
    await renumberDraft(deps(), 'M02-4a');
    const after = snapshotOf(dir);
    const again = await renumberDraft(deps(), 'M02-4a');
    expect(again).toEqual({ status: 'already-renumbered', tag: '0002_m02_4a', changes: [] });
    expect(snapshotOf(dir)).toEqual(after);
  });

  it('numbers two drafts one after the other, each with when = previous + 1', async () => {
    writeFileSync(join(dir, 'drafts', 'P-HOT.sql'), 'select 2;\n');
    await renumberDraft(deps(), 'M02-4a');
    const second = await renumberDraft(deps(), 'P-HOT');
    expect(second.tag).toBe('0003_p_hot');
    expect(readJournal(dir).entries.map((entry) => entry.when)).toEqual([1000, 2000, 2001, 2002]);
  });

  it('uses --name when given', async () => {
    const result = await renumberDraft(deps(), 'M02-4a', 'document_register');
    expect(result.tag).toBe('0002_document_register');
    expect(existsSync(join(dir, '0002_document_register.sql'))).toBe(true);
  });

  it('refuses on a dirty tree and changes nothing', async () => {
    clean = false;
    const before = snapshotOf(dir);
    await expect(renumberDraft(deps(), 'M02-4a')).rejects.toThrow(/uncommitted or untracked/);
    expect(snapshotOf(dir)).toEqual(before);
    expect(calls).toEqual([]);
  });

  it.each(['m02-4a', 'M02-4c', '../M02-4a', 'drafts/M02-4a', ''])(
    'refuses the slice id %j',
    async (id) => {
      await expect(renumberDraft(deps(), id)).rejects.toBeInstanceOf(RenumberRefusal);
    },
  );

  it.each(['Bad-Name', '1abc', 'a b', '../x', ''])('refuses the name %j', async (name) => {
    await expect(renumberDraft(deps(), 'M02-4a', name)).rejects.toThrow(/must match/);
  });

  it('refuses when there is neither a draft nor a migration', async () => {
    await expect(renumberDraft(deps(), 'M03-1')).rejects.toThrow(/no draft drafts\/M03-1.sql/);
  });

  it('refuses when the draft exists but the journal already has that name', async () => {
    await renumberDraft(deps(), 'M02-4a');
    writeFileSync(join(dir, 'drafts', 'M02-4a.sql'), DRAFT_SQL);
    const before = snapshotOf(dir);
    await expect(renumberDraft(deps(), 'M02-4a')).rejects.toThrow(/already has 0002_m02_4a/);
    expect(snapshotOf(dir)).toEqual(before);
  });

  it('writes nothing when computing the snapshot fails', async () => {
    const before = snapshotOf(dir);
    const failing: RenumberDeps = {
      ...deps(),
      snapshotFor: () => Promise.reject(new Error('drizzle-kit exploded')),
    };
    await expect(renumberDraft(failing, 'M02-4a')).rejects.toThrow('drizzle-kit exploded');
    expect(snapshotOf(dir)).toEqual(before);
  });
});

describe('defaultMigrationName', () => {
  it.each([
    ['M02-4a', 'm02_4a'],
    ['P-MIG', 'p_mig'],
    ['M10-12', 'm10_12'],
  ])('%s becomes %s', (sliceId, name) => {
    expect(defaultMigrationName(sliceId)).toBe(name);
  });
});
