/** Entry of the compositor process: one request, one answer, then it ends. */
import { readFile } from 'node:fs/promises';
import { assertNothingAbsent } from './absent-objects.js';
import { composeOverlay } from './compose.js';
import { OverlayError } from './errors.js';
import { flattenSource } from './flatten.js';
import { readPageFrames } from './load.js';
import type { OverlayRequest, OverlayResponse, OverlayValue } from './protocol.js';
import { printCopy } from './print-copy.js';
import { readSheetWords } from './sheet-words.js';
import { armWatchdog } from './watchdog.js';

/** Refuses a result larger than the process that asked for it should hold. */
function bounded(bytes: Uint8Array, limit: number): Uint8Array {
  if (bytes.length > limit) throw new OverlayError('MEMORY_LIMIT');
  return bytes;
}

async function work(request: OverlayRequest): Promise<OverlayValue> {
  switch (request.kind) {
    case 'flatten': {
      await assertNothingAbsent(
        await readFile(request.upload),
        await readFile(request.xref, 'utf8'),
      );
      const result = await flattenSource(await readFile(request.rewritten));
      return { ...result, canonical: bounded(result.canonical, request.maxOutputBytes) };
    }
    case 'frames':
      return readPageFrames(request.source);
    case 'compose':
      return bounded(await composeOverlay(request.job), request.maxOutputBytes);
    case 'words':
      return readSheetWords(request.source, request.maxPages);
    case 'print': {
      const copy = await printCopy(request.job);
      return { ...copy, pdf: bounded(copy.pdf, request.maxOutputBytes) };
    }
  }
}

async function answer(request: OverlayRequest): Promise<OverlayResponse> {
  try {
    return { ok: true, value: await work(request) };
  } catch (error) {
    const code = error instanceof OverlayError ? error.code : 'FAILED';
    const cause = error instanceof OverlayError ? error.cause : error;
    const causeName = cause instanceof Error ? cause.name : '';
    // Only the message of this one refusal is ours from end to end.
    const detail = code === 'SOURCE_UNKNOWN_CONTENT' ? (cause as Error).message : undefined;
    return { ok: false, code, causeName, ...(detail !== undefined && { detail }) };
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
