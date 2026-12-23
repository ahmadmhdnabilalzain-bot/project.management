import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type QpdfOptions, withRewrite } from './qpdf.js';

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

const LIMITS = { maxMemoryBytes: 256 * 2 ** 20, timeoutMs: 1_000 };
const read = (options: QpdfOptions) =>
  withRewrite(new Uint8Array([1]), options, ({ rewritten }) => readFile(rewritten));
/** A stand-in is a shell script, which writes where it likes: it is started as it is. */
const rewrite = (qpdfPath: string, options: Partial<QpdfOptions> = {}) =>
  read({
    ...LIMITS,
    qpdfPath,
    launch: (program, args) => ({ command: program, args: [...args] }),
    ...options,
  });

describe('the qpdf process', () => {
  it('is confined: a script put in its place cannot even start its shell', async () => {
    const qpdfPath = await standIn('confined', 'echo done > out.pdf');
    await expect(read({ ...LIMITS, qpdfPath })).rejects.toMatchObject({ code: 'FAILED' });
  });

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
    const running = rewrite(huge, { maxOutputBytes: 1_000_000, timeoutMs: 5_000 });
    await expect(running).rejects.toMatchObject({ code: 'MEMORY_LIMIT' });
  });

  it('is told not to repair, and is bounded in processor time and memory', async () => {
    const seen = await standIn('limits', '{ echo "$@"; ulimit -t; ulimit -v; } > out.pdf');
    const [args, seconds, kilobytes] = (await rewrite(seen)).toString().split('\n');
    expect(args).toContain('--suppress-recovery');
    expect(seconds).toBe('1');
    expect(kilobytes).toBe(String(256 * 1024));
  });

  it.each([
    ['succeeds', 'pwd > out.pdf; exit 0'],
    ['fails', 'pwd > /dev/stderr; exit 2'],
  ])('leaves no folder behind when it %s', async (_name, script) => {
    const record = join(folder, 'where');
    const qpdf = await standIn('where', `pwd > ${record}; ${script}`);
    await rewrite(qpdf).catch(() => undefined);
    const used = (await readFile(record, 'utf8')).trim();
    expect(used).toContain('pm-pdf-');
    await expect(stat(used)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('reports being stopped from outside as an interruption', async () => {
    const stopped = await standIn('stopped', 'kill -TERM $$');
    await expect(rewrite(stopped)).rejects.toMatchObject({ code: 'INTERRUPTED' });
  });

  it('says how it ended, without repeating what it printed', async () => {
    const qpdfPath = await standIn('loud', 'echo "text from the file" >&2; exit 7');
    await expect(rewrite(qpdfPath)).rejects.toMatchObject({
      cause: { message: 'qpdf ended with 7' },
    });
  });

  it('gives the reason of a caller that leaves', async () => {
    const caller = new AbortController();
    const running = rewrite(await standIn('slow', 'exec /usr/bin/sleep 30'), {
      signal: caller.signal,
    });
    setTimeout(() => {
      caller.abort(new Error('caller left'));
    }, 100);
    await expect(running).rejects.toThrow('caller left');
  });

  it('does not write through a link left where its listing goes', async () => {
    const victim = join(folder, 'victim');
    await writeFile(victim, 'untouched');
    // The first run, which rewrites, leaves the link; the second would write the listing into it.
    const planted = await standIn('planted', `echo x > out.pdf; ln -sf ${victim} xref.txt`);

    await expect(rewrite(planted)).rejects.toMatchObject({ code: 'FAILED' });
    await expect(readFile(victim, 'utf8')).resolves.toBe('untouched');
  });

  it.each([
    ['a link', 'ln -sf /proc/self/environ out.pdf'],
    ['a pipe', '/usr/bin/mkfifo out.pdf 2>/dev/null; exit 0'],
  ])('takes nothing where the rewritten file is %s', async (_what, script) => {
    await expect(rewrite(await standIn('left', script))).rejects.toMatchObject({ code: 'FAILED' });
  });
});
