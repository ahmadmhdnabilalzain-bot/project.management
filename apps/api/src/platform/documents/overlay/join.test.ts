import { PDFDocument } from '@cantoo/pdf-lib';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { joinPdfs, type PdfPart } from './join.js';
import { withFolder } from './workspace.js';

const LIMITS = {
  maxMemoryBytes: 512 * 2 ** 20,
  timeoutMs: 20_000,
  maxPages: 10,
  maxTotalBytes: 2 ** 20,
  maxParts: 5,
  totalTimeoutMs: 20_000,
};

/** A PDF of blank pages of the given widths, by which each page is known again. */
async function pagesOf(...widths: number[]): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  for (const width of widths) document.addPage([width, 200]);
  return document.save();
}

const part = (name: string, content: Uint8Array): PdfPart => ({ name, content });

const widthsOf = async (pdf: Uint8Array): Promise<number[]> =>
  (await PDFDocument.load(pdf)).getPages().map((page) => page.getWidth());

/** The file protected with the given password for opening, empty for restrictions only. */
const encrypted = (content: Uint8Array, userPassword: string): Promise<Uint8Array> =>
  withFolder(async (folder) => {
    await writeFile(join(folder, 'in.pdf'), content);
    const args = ['--encrypt', userPassword, 'owner', '256', '--', 'in.pdf', 'out.pdf'];
    await promisify(execFile)('/usr/bin/qpdf', args, { cwd: folder });
    return readFile(join(folder, 'out.pdf'));
  });

/** A file that opens, with a page whose drawing cannot be unpacked. */
async function damagedStream(): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  document.addPage([101, 200]).drawText('A page with something on it');
  const saved = Buffer.from(await document.save({ useObjectStreams: false }));
  const start = saved.indexOf('stream\n') + 'stream\n'.length;
  saved.fill(0x41, start, start + 8);
  return saved;
}

describe('joinPdfs', () => {
  it('gives the pages of every part, in the order of the parts', async () => {
    const parts = [
      part('cover', await pagesOf(101)),
      part('sheet', await pagesOf(202, 203)),
      part('stamped', await pagesOf(304)),
    ];

    const joined = await joinPdfs(parts, LIMITS);

    expect(await widthsOf(joined.pdf)).toEqual([101, 202, 203, 304]);
    expect(joined.pageCount).toBe(4);
  });

  it('gives the same bytes for the same parts', async () => {
    const parts = [part('a', await pagesOf(101)), part('b', await pagesOf(202))];

    const [first, second] = [await joinPdfs(parts, LIMITS), await joinPdfs(parts, LIMITS)];

    expect(Buffer.from(first.pdf).equals(Buffer.from(second.pdf))).toBe(true);
  });

  it.each([
    ['is no PDF', () => Promise.resolve(Buffer.from('not a PDF')), 'SOURCE_DAMAGED'],
    ['is cut short', async () => (await pagesOf(101)).slice(0, 120), 'SOURCE_DAMAGED'],
    ['has a page that cannot be unpacked', damagedStream, 'SOURCE_DAMAGED'],
    ['needs a password', async () => encrypted(await pagesOf(101), 'x'), 'SOURCE_ENCRYPTED'],
    ['only restricts use', async () => encrypted(await pagesOf(101), ''), 'SOURCE_ENCRYPTED'],
  ])('refuses the join and names the file that %s', async (_, content, code) => {
    const parts = [part('good.pdf', await pagesOf(101)), part('bad.pdf', await content())];

    const refused = await joinPdfs(parts, LIMITS).catch((error: unknown) => error);

    expect(refused).toMatchObject({ name: 'JoinRefusal', code, part: 'bad.pdf' });
    expect(String(refused)).not.toContain('bad.pdf');
  });

  it('refuses more pages than the limit', async () => {
    const parts = [part('a', await pagesOf(101, 102)), part('b', await pagesOf(103))];

    await expect(joinPdfs(parts, { ...LIMITS, maxPages: 2 })).rejects.toMatchObject({
      code: 'TOO_MANY_PAGES',
      part: null,
    });
    await expect(joinPdfs(parts, { ...LIMITS, maxPages: 3 })).resolves.toBeDefined();
  });

  it('refuses parts that are too large together, before reading any', async () => {
    const parts = [part('a', Buffer.alloc(600)), part('b', Buffer.alloc(600))];

    await expect(joinPdfs(parts, { ...LIMITS, maxTotalBytes: 1000 })).rejects.toMatchObject({
      code: 'TOO_LARGE',
      part: null,
    });
  });

  it('refuses when qpdf runs out of memory, without blaming the file', async () => {
    const parts = [part('a.pdf', await pagesOf(101))];

    await expect(joinPdfs(parts, { ...LIMITS, maxMemoryBytes: 8 * 2 ** 20 })).rejects.toMatchObject(
      { name: 'JoinRefusal', code: 'FAILED', part: null },
    );
  });

  it('refuses more files than the limit, before reading any', async () => {
    const parts = [part('a', Buffer.from('x')), part('b', Buffer.from('y'))];

    await expect(joinPdfs(parts, { ...LIMITS, maxParts: 1 })).rejects.toMatchObject({
      code: 'TOO_MANY_FILES',
      part: null,
    });
  });

  it.each([
    ['one run', { timeoutMs: 1 }],
    ['the whole join', { totalTimeoutMs: 1 }],
  ])('names no file when %s takes too long', async (_, limit) => {
    const parts = [part('a.pdf', await pagesOf(101))];

    await expect(joinPdfs(parts, { ...LIMITS, ...limit })).rejects.toMatchObject({
      name: 'JoinRefusal',
      code: 'TIME_LIMIT',
      part: null,
    });
  });

  it('refuses to join nothing', async () => {
    await expect(joinPdfs([], LIMITS)).rejects.toThrow('at least one part');
  });

  it('stops when the caller has stopped', async () => {
    const signal = AbortSignal.abort();
    const parts = [part('a', await pagesOf(101))];

    await expect(joinPdfs(parts, { ...LIMITS, signal })).rejects.toThrow();
  });
});
