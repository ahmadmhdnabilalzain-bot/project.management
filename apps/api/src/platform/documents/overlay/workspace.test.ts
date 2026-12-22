import { mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ABANDONED_AFTER_MS, sweepAbandoned, withFolder } from './workspace.js';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pm-sweep-test-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const aged = async (name: string) => {
  const path = join(root, name);
  await mkdir(path);
  await writeFile(join(path, 'in.pdf'), 'drawing');
  const then = new Date(Date.now() - ABANDONED_AFTER_MS - 60_000);
  await utimes(path, then, then);
  return path;
};

describe('the folder a file is rewritten in', () => {
  it('is removed after use, also when the use fails', async () => {
    await withFolder((folder) => writeFile(join(folder, 'in.pdf'), 'drawing'), root);
    const failing = withFolder(() => Promise.reject(new Error('stopped')), root);
    await expect(failing).rejects.toThrow('stopped');
    expect(await readdir(root)).toEqual([]);
  });

  it('is swept when a killed process left it behind, and nothing else is', async () => {
    await aged('pm-pdf-old');
    await aged('someone-else');
    await mkdir(join(root, 'pm-pdf-in-use'));
    await symlink(await aged('kept-target'), join(root, 'pm-pdf-link'));

    await sweepAbandoned(root);

    expect((await readdir(root)).sort()).toEqual([
      'kept-target',
      'pm-pdf-in-use',
      'pm-pdf-link',
      'someone-else',
    ]);
    expect(await readdir(join(root, 'kept-target'))).toEqual(['in.pdf']);
  });
});
