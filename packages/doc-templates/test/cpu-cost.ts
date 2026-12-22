/**
 * CPU time of this thread for one run, so that a test says how much work was done and not how
 * busy the machine was. The same method as `cpu-cost.test-support.ts` of `@pm/contracts`.
 */

/** Long enough that the clock's tick is a small error. */
const SAMPLE_MICROS = 60_000;

export function cpuMicrosPerRun(work: () => unknown): number {
  work(); // Left out: it pays V8's one-off compilation.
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
