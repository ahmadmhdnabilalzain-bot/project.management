/** Entry of the text process: one file, one answer, then it ends. */
import { armWatchdog } from '../overlay/watchdog.js';
import { readOffice } from './office.js';
import { readPages } from './pages.js';
import type { TextReadErrorCode, TextRequest, TextResponse } from './protocol.js';

/** What the PDF library's refusals mean for us. Anything else is `FAILED`. */
const REFUSALS: Readonly<Record<string, TextReadErrorCode>> = {
  InvalidPDFException: 'UNREADABLE',
  FormatError: 'UNREADABLE',
  PasswordException: 'ENCRYPTED',
  UnpackedTooLargeError: 'SOURCE_TOO_LARGE',
};

async function answer(request: TextRequest): Promise<TextResponse> {
  try {
    const { source, type } = request;
    const value =
      type === 'pdf' ? await readPages(source, request) : readOffice(source, type, request);
    return { ok: true, value };
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    return { ok: false, code: REFUSALS[name] ?? 'FAILED' };
  }
}

/** Sends the answer and lets the process end. */
function reply(response: TextResponse): void {
  const send = process.send?.bind(process);
  if (send === undefined) throw new Error('The text process has no channel to answer on.');
  send(response, undefined, undefined, () => {
    process.disconnect?.();
  });
}

// A parent that is gone wants no answer.
process.once('disconnect', () => process.exit(0));

process.once('message', (request: TextRequest) => {
  // A failure to arm ends the process before the file is read.
  void armWatchdog(request)
    .then(() => answer(request))
    .then(reply);
});
