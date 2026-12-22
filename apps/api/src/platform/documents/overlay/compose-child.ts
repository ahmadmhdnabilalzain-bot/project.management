/** Entry of the compositor process: one request, one answer, then it ends. */
import { composeOverlay } from './compose.js';
import { OverlayError } from './errors.js';
import { flattenSource } from './flatten.js';
import { readPageFrames } from './load.js';
import type { OverlayRequest, OverlayResponse } from './protocol.js';
import { armWatchdog } from './watchdog.js';

function work(request: OverlayRequest) {
  switch (request.kind) {
    case 'flatten':
      return flattenSource(request.rewritten);
    case 'frames':
      return readPageFrames(request.source);
    case 'compose':
      return composeOverlay(request.job);
  }
}

async function answer(request: OverlayRequest): Promise<OverlayResponse> {
  try {
    return { ok: true, value: await work(request) };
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

// A parent that is gone wants no answer.
process.once('disconnect', () => process.exit(0));

process.once('message', (request: OverlayRequest) => {
  // A failure to arm ends the process before the file is read.
  void armWatchdog(request)
    .then(() => answer(request))
    .then(reply);
});
