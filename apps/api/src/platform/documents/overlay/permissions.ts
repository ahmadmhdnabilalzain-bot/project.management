/**
 * The flags that leave the compositor process nothing but its own code: no other file, no
 * write, no network, no program. It may start a thread only for its memory watchdog, and gives
 * that right up before it reads anything (watchdog.ts).
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The entry's folder, and the packages and manifests Node resolves its imports through. */
export function readablePaths(entry: URL): string[] {
  let folder = dirname(fileURLToPath(entry));
  const paths = [folder];
  for (;;) {
    const candidates = [join(folder, 'node_modules'), join(folder, 'package.json')];
    paths.push(...candidates.filter((path) => existsSync(path)));
    if (dirname(folder) === folder) return paths;
    folder = dirname(folder);
  }
}

/** `also` names single files to read, such as the one being processed. */
export function permissionFlags(entry: URL, also: readonly string[] = []): string[] {
  return [
    '--permission',
    '--allow-worker',
    ...[...readablePaths(entry), ...also].map((path) => `--allow-fs-read=${path}`),
  ];
}
