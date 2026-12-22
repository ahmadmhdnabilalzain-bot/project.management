/**
 * Refuses a file that refers to an object it does not hold: a drawing, an image or a mark that is
 * gone. The rewrite drops such a reference without a word, so it is looked for in qpdf's listing
 * of the upload. The listing is as untrusted as the upload: it is read in the sandboxed process.
 */
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { OverlayError } from './errors.js';

/** The two lines that say so. A text in the file is quoted and indented, so it cannot pass. */
const OBJECT_LINE = /^ {6}"obj:\d+ \d+ R": \{$/;
const ABSENT_LINE = '        "value": null';

export async function assertNothingAbsent(listing: string): Promise<void> {
  const input = createReadStream(listing);
  const lines = createInterface({ input });
  let inObject = false;
  try {
    for await (const line of lines) {
      if (inObject && line === ABSENT_LINE) {
        throw new OverlayError('SOURCE_DAMAGED', {
          cause: new Error('the file refers to an object that it does not hold'),
        });
      }
      inObject = OBJECT_LINE.test(line);
    }
  } finally {
    lines.close();
    input.destroy();
  }
}
