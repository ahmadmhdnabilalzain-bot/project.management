/** Entry of the renderer process: one page, one answer, then it ends. */
import { armWatchdog } from '../overlay/watchdog.js';
import type { RecogniseErrorCode, RenderRequest, RenderResponse } from './protocol.js';
import { inkIn, renderPage } from './render-page.js';

/** What the PDF library's refusals mean for us. Anything else is `FAILED`. */
const REFUSALS: Readonly<Record<string, RecogniseErrorCode>> = {
  InvalidPDFException: 'UNREADABLE',
  FormatError: 'UNREADABLE',
  PasswordException: 'ENCRYPTED',
};

async function answer(request: RenderRequest): Promise<RenderResponse> {
  try {
    if (request.inkIn !== undefined) {
      return { ok: true, ink: await inkIn(request, request.inkIn) };
    }
    await renderPage(request);
    return { ok: true };
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    return { ok: false, code: REFUSALS[name] ?? 'FAILED' };
  }
}

/** Sends the answer and lets the process end. */
function reply(response: RenderResponse): void {
  const send = process.send?.bind(process);
  if (send === undefined) throw new Error('The renderer process has no channel to answer on.');
  send(response, undefined, undefined, () => {
    process.disconnect?.();
  });
}

// A parent that is gone wants no answer.
process.once('disconnect', () => process.exit(0));

process.once('message', (request: RenderRequest) => {
  // A failure to arm ends the process before the file is read.
  void armWatchdog(request)
    .then(() => answer(request))
    .then(reply);
});
