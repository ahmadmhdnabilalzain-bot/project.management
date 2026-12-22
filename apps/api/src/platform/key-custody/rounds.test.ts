import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { HEARTBEAT_FILE, runRounds } from './rounds.js';

it('writes the heartbeat after each check, and stops when told to', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'pm-rounds-'));
  const stop = new AbortController();
  let checks = 0;
  const beats: string[] = [];
  try {
    await runRounds({
      directory,
      checkSeconds: 0.01,
      stop: stop.signal,
      check: async () => {
        checks += 1;
        if (checks === 1) return;
        beats.push(await readFile(path.join(directory, HEARTBEAT_FILE), 'utf8'));
        stop.abort();
      },
    });
    expect(checks).toBe(2);
    expect(Date.parse(beats[0] ?? '')).not.toBeNaN();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('removes the last run’s heartbeat first, so a process that keeps crashing is never ready', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'pm-rounds-'));
  const heartbeat = path.join(directory, HEARTBEAT_FILE);
  await writeFile(heartbeat, new Date().toISOString());
  try {
    await expect(
      runRounds({
        directory,
        checkSeconds: 0.01,
        stop: new AbortController().signal,
        check: () => Promise.reject(new Error('crash')),
      }),
    ).rejects.toThrow('crash');
    await expect(readFile(heartbeat)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
