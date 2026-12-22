/**
 * The folder a file is rewritten in. It holds a client's drawing, so it is removed after use,
 * and what a killed process left behind is removed when the next one starts.
 */
import { lstat, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PREFIX = 'pm-pdf-';
/** Far longer than any run: a folder this old has no owner left. */
export const ABANDONED_AFTER_MS = 60 * 60 * 1000;

export async function withFolder<Result>(
  use: (folder: string) => Promise<Result>,
  root = tmpdir(),
): Promise<Result> {
  // The real path: the permissions of a child are compared with it.
  const folder = await realpath(await mkdtemp(join(root, PREFIX)));
  try {
    return await use(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

const gone = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

/** Removes old folders of ours: by name, by owner and by age. */
export async function sweepAbandoned(root = tmpdir(), now = Date.now()): Promise<void> {
  for (const name of await readdir(root)) {
    if (!name.startsWith(PREFIX)) continue;
    const path = join(root, name);
    try {
      const found = await lstat(path);
      const ours = found.isDirectory() && found.uid === process.getuid?.();
      if (ours && now - found.mtimeMs > ABANDONED_AFTER_MS) {
        await rm(path, { recursive: true, force: true });
      }
    } catch (error) {
      // Another process swept it first.
      if (!gone(error)) throw error;
    }
  }
}
