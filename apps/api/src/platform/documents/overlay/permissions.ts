/**
 * The flags that leave the compositor process nothing but its own code: no other file, no
 * write, no network, no program. The one right it gets is a thread, for its memory watchdog,
 * and a thread has the same restrictions.
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The entry's folder, and the packages and manifests Node resolves its imports through. */
function readablePaths(entry: URL): string[] {
  let folder = dirname(fileURLToPath(entry));
  const paths = [folder];
  for (;;) {
    const candidates = [join(folder, 'node_modules'), join(folder, 'package.json')];
    paths.push(...candidates.filter((path) => existsSync(path)));
    if (dirname(folder) === folder) return paths;
    folder = dirname(folder);
  }
}

export function permissionFlags(entry: URL): string[] {
  return [
    '--permission',
    '--allow-worker',
    ...readablePaths(entry).map((path) => `--allow-fs-read=${path}`),
  ];
}
