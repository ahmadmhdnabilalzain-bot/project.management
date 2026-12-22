/** Entry of the compositor process: one request, one answer, then it ends. */
import { composeOverlay, readPageFrames } from './compose.js';
import { OverlayError } from './errors.js';
import type { OverlayRequest, OverlayResponse } from './protocol.js';
import { armWatchdog } from './watchdog.js';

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
  // A failure to arm ends the process before the file is read.
  void armWatchdog(request.maxMemoryBytes)
    .then(() => answer(request))
    .then(reply);
});
