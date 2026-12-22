/** The guard's loop: one check, then a heartbeat file that the health check reads the age of. */
import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

export const HEARTBEAT_FILE = 'heartbeat';

export interface Rounds {
  readonly check: () => Promise<void>;
  readonly directory: string;
  readonly checkSeconds: number;
  readonly stop: AbortSignal;
}

/**
 * Runs until `stop` is aborted. A round that cannot write its heartbeat ends the process. The last
 * run's heartbeat is removed first, so that the probes see only rounds of this process: one that
 * keeps crashing is never ready.
 */
export async function runRounds({ check, directory, checkSeconds, stop }: Rounds): Promise<void> {
  const heartbeat = path.join(directory, HEARTBEAT_FILE);
  await rm(heartbeat, { force: true });
  while (!stop.aborted) {
    await check();
    await writeFile(heartbeat, new Date().toISOString());
    await pause(checkSeconds * 1000, undefined, { signal: stop }).catch((error: unknown) => {
      if (!stop.aborted) throw error;
    });
  }
}
