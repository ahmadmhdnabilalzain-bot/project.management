/**
 * The memory limit of the compositor process. It runs on its own thread, so it still fires while
 * the parser keeps the main thread busy, and it counts buffers that a heap limit does not.
 */
import { Worker } from 'node:worker_threads';

const WATCH = `const { workerData } = require('node:worker_threads');
setInterval(() => {
  if (process.memoryUsage.rss() > workerData) process.kill(process.pid, 'SIGKILL');
}, 5);`;

/**
 * Starts the watch, then gives up the right to start threads: one started later with its own
 * flags would not be bound by the permissions of this process. Nothing untrusted may be read
 * before this resolves.
 */
export async function armWatchdog(maxMemoryBytes: number): Promise<void> {
  const worker = new Worker(WATCH, { eval: true, workerData: maxMemoryBytes });
  await new Promise<void>((resolve, reject) => {
    worker.once('online', resolve);
    worker.once('error', reject);
  });
  worker.unref();
  process.permission.drop('worker');
}
