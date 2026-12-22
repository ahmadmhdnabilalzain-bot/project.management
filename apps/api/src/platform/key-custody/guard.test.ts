import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeyGuard } from './guard.js';
import { cutAfterSeal, snapshotArchive, tarGzip } from './snapshot-archive.test-support.js';
import { SnapshotDirectory } from './snapshots.js';
import type { StoreState } from './store-api.js';

const HOUR = 3_600_000;
const START = Date.UTC(2027, 0, 1);
const SETTINGS = { intervalHours: 24, maxAgeHours: 26, keepDays: 30, repeatMinutes: 60 };

let directory: string;
let clock: number;
let state: StoreState;
let snapshotWorks: boolean;
let mailWorks: boolean;
let mails: string[];
let errorLines: unknown[][];
let guard: KeyGuard;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'pm-guard-'));
  clock = START;
  state = 'unsealed';
  snapshotWorks = true;
  mailWorks = true;
  mails = [];
  errorLines = [];
  guard = new KeyGuard(
    {
      state: () => Promise.resolve(state),
      snapshot: async (file) => {
        if (!snapshotWorks) throw new Error('refused');
        await writeFile(file, snapshotArchive());
        await utimes(file, new Date(clock), new Date(clock));
      },
    },
    new SnapshotDirectory(directory),
    {
      send: (subject) => {
        if (!mailWorks) return Promise.reject(new Error('relay down'));
        mails.push(subject);
        return Promise.resolve();
      },
    },
    { info: vi.fn(), error: (...line) => errorLines.push(line) },
    SETTINGS,
    () => new Date(clock),
  );
});
afterEach(() => rm(directory, { recursive: true, force: true }));

const after = async (hours: number) => {
  clock += hours * HOUR;
  await guard.check();
};
const snapshots = async () =>
  (await readdir(directory)).filter((name) => name.endsWith('.snap')).length;
const SEALED = 'Key store sealed or unreachable: the application is down';
const STALE = 'Key store backup is late';

describe('the key guard', () => {
  it('takes a snapshot at once, then one a day, and says nothing', async () => {
    await after(0);
    await after(23);
    expect(await snapshots()).toBe(1);
    await after(1);
    expect(await snapshots()).toBe(2);
    expect(mails).toEqual([]);
  });

  it.each<StoreState>(['sealed', 'unreachable'])(
    'tells the share holders when the store is %s, hourly, and when it is back',
    async (broken) => {
      await after(0);
      state = broken;
      await after(0.1);
      await after(0.5);
      expect(mails).toEqual([SEALED]);
      await after(0.5);
      expect(mails).toEqual([SEALED, SEALED]);
      state = 'unsealed';
      await after(0.1);
      expect(mails.at(-1)).toBe(`Resolved: ${SEALED}`);
      await after(2);
      expect(mails).toHaveLength(3);
    },
  );

  it('alerts when the last good snapshot is older than 26 hours, not before', async () => {
    await after(0);
    snapshotWorks = false;
    await after(25.9);
    expect(mails).toEqual([]);
    await after(0.2);
    expect(mails).toEqual([STALE]);
    snapshotWorks = true;
    await after(0.1);
    expect(mails).toEqual([STALE, `Resolved: ${STALE}`]);
  });

  it('logs a failed mail without what the mail server said', async () => {
    state = 'sealed';
    mailWorks = false;
    await after(0);
    expect(JSON.stringify(errorLines)).not.toContain('relay down');
    expect(errorLines).toContainEqual([{ errorName: 'Error' }, 'The alert could not be sent']);
  });

  it('keeps trying a mail that did not leave', async () => {
    state = 'sealed';
    mailWorks = false;
    await after(0);
    mailWorks = true;
    await after(0.02);
    expect(mails).toContain(SEALED);
  });

  it('keeps no half-written or wrong file as a snapshot', async () => {
    const store = new SnapshotDirectory(directory);
    await expect(
      store.add(new Date(START), (file) => writeFile(file, '{"errors":["denied"]}')),
    ).rejects.toThrow('not a whole snapshot');
    expect(await readdir(directory)).toEqual([]);
  });

  const whole = snapshotArchive(randomBytes(200_000));
  it.each([
    ['cut in the middle', whole.subarray(0, whole.length / 2)],
    ['cut before the gzip trailer', whole.subarray(0, -4)],
    ['without the seal entry', tarGzip({ 'meta.json': '{}', 'state.bin': 'state' })],
    ['with an empty seal entry', tarGzip({ 'state.bin': 'state', 'SHA256SUMS.sealed': '' })],
    ['cut in a header after the seal', cutAfterSeal(100)],
    ['cut in an entry after the seal', cutAfterSeal(512 + 100)],
  ])('keeps no archive %s', async (_how, archive) => {
    const store = new SnapshotDirectory(directory);
    await expect(store.add(new Date(START), (file) => writeFile(file, archive))).rejects.toThrow(
      'not a whole snapshot',
    );
    expect(await readdir(directory)).toEqual([]);
  });

  it('keeps a whole archive larger than one read', async () => {
    const store = new SnapshotDirectory(directory);
    await store.add(new Date(START), (file) => writeFile(file, whole));
    expect(await snapshots()).toBe(1);
  });

  it('removes old snapshots and never the newest', async () => {
    await after(0);
    await after(24);
    snapshotWorks = false;
    const store = new SnapshotDirectory(directory);
    await expect(store.prune(new Date(START + 365 * 24 * HOUR), 30)).resolves.toBe(1);
    expect(await snapshots()).toBe(1);
  });
});
