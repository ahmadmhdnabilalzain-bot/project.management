/**
 * The limits of the compositor process. They run on a thread of their own, so they still hold
 * while the parser keeps the main thread busy, and memory counts buffers that a heap limit does
 * not. The deadline is the parent's too; this one holds when the parent is gone.
 */
import { Worker } from 'node:worker_threads';

const WATCH = `const { workerData } = require('node:worker_threads');
const end = Date.now() + workerData.timeoutMs;
setInterval(() => {
  if (process.memoryUsage.rss() > workerData.maxMemoryBytes) process.kill(process.pid, 'SIGKILL');
  if (Date.now() > end) process.kill(process.pid, 'SIGALRM');
}, 5);`;

export interface Watch {
  readonly maxMemoryBytes: number;
  readonly timeoutMs: number;
}

/**
 * Starts the watch, then gives up the right to start threads: one started later with its own
 * flags would not be bound by the permissions of this process. Nothing untrusted may be read
 * before this resolves.
 */
export async function armWatchdog({ maxMemoryBytes, timeoutMs }: Watch): Promise<void> {
  const worker = new Worker(WATCH, { eval: true, workerData: { maxMemoryBytes, timeoutMs } });
  await new Promise<void>((resolve, reject) => {
    worker.once('online', resolve);
    worker.once('error', reject);
  });
  worker.unref();
  process.permission.drop('worker');
}
