import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { rewriteSource } from './qpdf.js';

/** Stands in for qpdf, to see what the process around it is given and how its end is read. */
let folder: string;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'pm-qpdf-test-'));
});

afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

async function standIn(name: string, script: string): Promise<string> {
  const path = join(folder, name);
  await writeFile(path, `#!/bin/sh\n${script}\n`);
  await chmod(path, 0o755);
  return path;
}

const rewrite = (qpdfPath: string, signal?: AbortSignal) =>
  rewriteSource(new Uint8Array([1]), {
    qpdfPath,
    maxMemoryBytes: 256 * 2 ** 20,
    timeoutMs: 1_000,
    signal,
  });

describe('the qpdf process', () => {
  it('is given no environment variable', async () => {
    vi.stubEnv('PM_CANARY', 'not-for-the-parser');
    const out = await rewrite(await standIn('env', '/usr/bin/env > out.pdf'));
    const names = Buffer.from(out)
      .toString()
      .split('\n')
      .map((line) => line.split('=')[0])
      .filter((name) => name !== '');
    // The shell of the stand-in sets these itself.
    expect(names.filter((name) => !['PWD', 'SHLVL', '_', 'OLDPWD'].includes(name ?? ''))).toEqual(
      [],
    );
    vi.unstubAllEnvs();
  });

  it.each([
    ['stops at the deadline', 'exec /usr/bin/sleep 30', 'TIME_LIMIT'],
    ['cannot read the file', 'exit 2', 'SOURCE_DAMAGED'],
    ['warns of something it left out', 'echo "WARNING: in.pdf: odd" >&2; exit 3', 'SOURCE_DAMAGED'],
    ['wants a password', 'echo "in.pdf: invalid password" >&2; exit 2', 'SOURCE_ENCRYPTED'],
    ['runs out of memory', 'echo "std::bad_alloc" >&2; exit 2', 'MEMORY_LIMIT'],
    ['fails otherwise', 'exit 7', 'FAILED'],
  ])('that %s is reported by its code', async (_name, script, code) => {
    await expect(rewrite(await standIn('qpdf', script))).rejects.toMatchObject({ code });
  });

  it('may not write a file far larger than the API process should hold', async () => {
    const huge = await standIn('huge', 'exec /usr/bin/head -c 2000000 /dev/zero > out.pdf');
    const running = rewriteSource(new Uint8Array([1]), {
      qpdfPath: huge,
      maxMemoryBytes: 256 * 2 ** 20,
      maxOutputBytes: 1_000_000,
      timeoutMs: 5_000,
    });
    await expect(running).rejects.toMatchObject({ code: 'MEMORY_LIMIT' });
  });

  it('says how it ended, without repeating what it printed', async () => {
    const qpdfPath = await standIn('loud', 'echo "text from the file" >&2; exit 7');
    await expect(rewrite(qpdfPath)).rejects.toMatchObject({
      cause: { message: 'qpdf ended with 7' },
    });
  });

  it('gives the reason of a caller that leaves', async () => {
    const caller = new AbortController();
    const running = rewrite(await standIn('slow', 'exec /usr/bin/sleep 30'), caller.signal);
    setTimeout(() => {
      caller.abort(new Error('caller left'));
    }, 100);
    await expect(running).rejects.toThrow('caller left');
  });
});
