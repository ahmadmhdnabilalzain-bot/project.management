/** Entry of the compositor process: one request, one answer, then it ends. */
import { Worker } from 'node:worker_threads';
import { composeOverlay, readPageFrames } from './compose.js';
import { OverlayError } from './errors.js';
import type { OverlayRequest, OverlayResponse } from './protocol.js';

/**
 * Kills this process when it grows past the limit. It runs on its own thread, so it still fires
 * while the parser keeps the main thread busy, and it counts buffers that a heap limit does not.
 */
function watchMemory(maxMemoryBytes: number): void {
  new Worker(
    `const { workerData } = require('node:worker_threads');
     setInterval(() => {
       if (process.memoryUsage.rss() > workerData) process.kill(process.pid, 'SIGKILL');
     }, 5);`,
    { eval: true, workerData: maxMemoryBytes },
  ).unref();
}

async function answer(request: OverlayRequest): Promise<OverlayResponse> {
  try {
    const value =
      request.kind === 'frames'
        ? await readPageFrames(request.source)
        : await composeOverlay(request.job);
    return { ok: true, value };
  } catch (error) {
    const code = error instanceof OverlayError ? error.code : 'FAILED';
    const cause = error instanceof OverlayError ? error.cause : error;
    return { ok: false, code, causeName: cause instanceof Error ? cause.name : '' };
  }
}

/** Sends the answer and lets the process end. */
function reply(response: OverlayResponse): void {
  const send = process.send?.bind(process);
  if (send === undefined) throw new Error('The compositor has no channel to answer on.');
  send(response, undefined, undefined, () => {
    process.disconnect?.();
  });
}

process.once('message', (request: OverlayRequest) => {
  watchMemory(request.maxMemoryBytes);
  void answer(request).then(reply);
});
