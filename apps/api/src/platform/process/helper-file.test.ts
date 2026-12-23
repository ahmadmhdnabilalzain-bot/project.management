/** Reading what a helper program left in its folder: only a plain file, never what it points to. */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readHelperFile } from './helper-file.js';

let folder: string;
const at = (name: string) => join(folder, name);

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'pm-helper-file-'));
  await writeFile(at('plain'), 'made');
  await symlink(at('plain'), at('link'));
  await symlink('/proc/self/environ', at('environment'));
  await mkdir(at('folder'));
  execFileSync('/usr/bin/mkfifo', [at('pipe')]);
});

afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe('a file a helper program made', () => {
  it('is read when it is a plain file within its size', async () => {
    await expect(readHelperFile(at('plain'), 4)).resolves.toEqual(Buffer.from('made'));
  });

  it.each(['link', 'environment', 'folder', 'pipe', 'absent'])(
    'is refused at once when it is a %s',
    async (name) => {
      await expect(readHelperFile(at(name), 1024)).rejects.toMatchObject({
        name: 'HelperFileError',
      });
    },
    5_000,
  );

  it('is refused when it is larger than allowed', async () => {
    await expect(readHelperFile(at('plain'), 3)).rejects.toMatchObject({
      name: 'HelperFileError',
      tooLarge: true,
    });
  });
});
