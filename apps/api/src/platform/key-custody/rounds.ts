/** The guard's loop: one check, then a heartbeat file that the health check reads the age of. */
import { writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

export const HEARTBEAT_FILE = 'heartbeat';

/** A long round beats at most this often. */
const BEAT_MS = 10_000;

export interface Rounds {
  /** `beat` says that the round is still making progress. */
  readonly check: (beat: () => void) => Promise<void>;
  readonly directory: string;
  readonly checkSeconds: number;
  readonly stop: AbortSignal;
  /** Test seam. */
  readonly beatMs?: number;
}

/**
 * The probes read the file's age. A first snapshot can take longer than the liveness probe allows
 * a silent process, so progress counts too, throttled.
 */
function heartbeatWriter(file: string, everyMs: number) {
  let last = 0;
  const write = (): void => {
    last = Date.now();
    writeFileSync(file, new Date(last).toISOString());
  };
  const progress = (): void => {
    if (Date.now() - last >= everyMs) write();
  };
  return { write, progress };
}

/**
 * Runs until `stop` is aborted. A round that cannot write its heartbeat ends the process. The last
 * run's heartbeat is removed first, so that the probes see only rounds of this process: one that
 * keeps crashing is never ready.
 */
export async function runRounds({
  check,
  directory,
  checkSeconds,
  stop,
  beatMs = BEAT_MS,
}: Rounds): Promise<void> {
  const heartbeat = path.join(directory, HEARTBEAT_FILE);
  await rm(heartbeat, { force: true });
  const beat = heartbeatWriter(heartbeat, beatMs);
  while (!stop.aborted) {
    await check(beat.progress);
    beat.write();
    await pause(checkSeconds * 1000, undefined, { signal: stop }).catch((error: unknown) => {
      if (!stop.aborted) throw error;
    });
  }
}
