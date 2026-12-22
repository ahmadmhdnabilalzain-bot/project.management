/**
 * The cost of a piece of work in reference units, so that a timing test says how much work was
 * done and not how busy the machine was. Both sides are CPU time of this thread (waiting for a
 * core does not count), and the ratio cancels the speed of the machine.
 */

/** A fixed linear pattern search, independent of the guard: a slower guard cannot slow it too. */
const HAYSTACK = 'the site team poured 40 m3 of concrete on level 3 today. '.repeat(4_000);

function referenceWork(): number {
  let found = 0;
  for (let round = 0; round < 8; round += 1) {
    found += HAYSTACK.match(/(?:level|concrete|today)\s*\d*/g)?.length ?? 0;
  }
  return found;
}

/** Long enough that the clock's tick (milliseconds on some kernels) is a small error. */
const SAMPLE_MICROS = 60_000;

/**
 * Mean CPU time of one run, over as many runs as fill the sample. A first run is left out: it
 * pays V8's one-off compilation of the patterns. Work slower than the sample runs once.
 */
function microsPerRun(work: () => unknown): number {
  work();
  const started = process.threadCpuUsage();
  let runs = 0;
  let spent: number;
  do {
    work();
    runs += 1;
    const { user, system } = process.threadCpuUsage(started);
    spent = user + system;
  } while (spent < SAMPLE_MICROS);
  return spent / runs;
}

/**
 * The most a scan of hostile text may cost: about 400 ms on the machine it was set on, where the
 * costliest case takes a few units. Backtracking costs seconds, hundreds of units more.
 */
export const HOSTILE_LIMIT_UNITS = 150;

export function costInReferenceUnits(work: () => unknown): number {
  return microsPerRun(work) / microsPerRun(referenceWork);
}
