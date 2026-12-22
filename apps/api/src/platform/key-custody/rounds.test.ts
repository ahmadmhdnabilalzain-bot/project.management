import { mkdtemp, readFile, rm } from 'node:fs/promises';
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
