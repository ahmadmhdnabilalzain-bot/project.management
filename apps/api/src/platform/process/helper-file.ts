/**
 * Reads a file that a helper program left in its folder. The helper reads uploaded files, so what
 * it leaves is not trusted: only a plain file of a bounded size is read, a link is not followed, and
 * a pipe does not make the reader wait.
 */
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

export class HelperFileError extends Error {
  override readonly name = 'HelperFileError';

  constructor(
    readonly tooLarge: boolean,
    options?: ErrorOptions,
  ) {
    super('A helper program left something other than a file of the expected size.', options);
  }
}

const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = constants;

export async function readHelperFile(path: string, maxBytes: number): Promise<Buffer> {
  const file = await open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK).catch((cause: unknown) => {
    throw new HelperFileError(false, { cause });
  });
  try {
    // Of the file that was opened, not of the name, which could stand for another by now.
    const found = await file.stat();
    if (!found.isFile()) throw new HelperFileError(false);
    if (found.size > maxBytes) throw new HelperFileError(true);
    return await file.readFile();
  } finally {
    await file.close();
  }
}
