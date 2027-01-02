/**
 * One PDF made of several, for a print pack. The parts are our own documents and copies, never an
 * upload as it came; each is still read in full first, so that a refusal can name the file.
 */
import { open, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OverlayError, type OverlayErrorCode } from './errors.js';
import { assertPlainFile, qpdf, type QpdfOptions } from './qpdf.js';
import { withFolder } from './workspace.js';

export interface PdfPart {
  /** What the person knows the file as. Never part of an error message, so it stays out of logs. */
  readonly name: string;
  readonly content: Uint8Array;
}

export interface JoinOptions extends QpdfOptions {
  readonly maxPages: number;
  /** The parts are held in memory together. */
  readonly maxTotalBytes: number;
  readonly maxParts: number;
  /** For the whole join; `timeoutMs` bounds only each run of qpdf. */
  readonly totalTimeoutMs: number;
}

export type JoinRefusalCode = OverlayErrorCode | 'TOO_MANY_FILES' | 'TOO_MANY_PAGES' | 'TOO_LARGE';

/** What says nothing about a file: the same join may pass another time. */
export const PASSING_CODES: ReadonlySet<JoinRefusalCode> = new Set([
  'FAILED',
  'INTERRUPTED',
  'TIME_LIMIT',
]);

export class JoinRefusal extends Error {
  override readonly name = 'JoinRefusal';

  constructor(
    readonly code: JoinRefusalCode,
    /** The file that was refused; null when no one file is at fault. */
    readonly part: string | null,
    options?: ErrorOptions,
  ) {
    super(`The files could not be joined: ${code}`, options);
  }
}

/** Runs qpdf and returns what it printed, by way of a file so that the size limit applies to it. */
async function printed(folder: string, args: string[], options: QpdfOptions): Promise<string> {
  const path = join(folder, 'listing.txt');
  const listing = await open(path, 'w');
  try {
    await qpdf(folder, args, options, listing.fd);
  } finally {
    await listing.close();
  }
  await assertPlainFile(path);
  return readFile(path, 'utf8');
}

/** The number of pages of a part that qpdf can read in full and that carries no protection. */
async function pagesOfPart(folder: string, file: string, options: QpdfOptions): Promise<number> {
  const report = await printed(folder, ['--suppress-recovery', '--check', file], options);
  // A file protected against printing or changes opens without a password, and is refused too.
  if (!report.split('\n').includes('File is not encrypted')) {
    throw new OverlayError('SOURCE_ENCRYPTED');
  }
  const pages = Number(
    await printed(folder, ['--suppress-recovery', '--show-npages', file], options),
  );
  if (!Number.isSafeInteger(pages) || pages < 1) throw new OverlayError('SOURCE_DAMAGED');
  return pages;
}

export interface Joined {
  readonly pdf: Uint8Array;
  readonly pageCount: number;
}

async function readParts(
  folder: string,
  parts: readonly PdfPart[],
  options: JoinOptions,
): Promise<{ readonly files: string[]; readonly pageCount: number }> {
  const files: string[] = [];
  let pages = 0;
  for (const [index, part] of parts.entries()) {
    const file = `part-${String(index)}.pdf`;
    await writeFile(join(folder, file), part.content);
    try {
      pages += await pagesOfPart(folder, file, options);
    } catch (error) {
      if (!(error instanceof OverlayError)) throw error;
      const name = PASSING_CODES.has(error.code) ? null : part.name;
      throw new JoinRefusal(error.code, name, { cause: error });
    }
    if (pages > options.maxPages) throw new JoinRefusal('TOO_MANY_PAGES', null);
    files.push(file);
  }
  return { files, pageCount: pages };
}

/**
 * One PDF with the pages of `parts`, in their order: pages only, so bookmarks and other things of a
 * whole document are left behind. One part that is refused refuses the whole join.
 */
export async function joinPdfs(parts: readonly PdfPart[], options: JoinOptions): Promise<Joined> {
  if (parts.length === 0) throw new Error('A PDF is joined from at least one part.');
  options.signal?.throwIfAborted();
  if (parts.length > options.maxParts) throw new JoinRefusal('TOO_MANY_FILES', null);
  const bytes = parts.reduce((total, part) => total + part.content.byteLength, 0);
  if (bytes > options.maxTotalBytes) throw new JoinRefusal('TOO_LARGE', null);
  const deadline = AbortSignal.timeout(options.totalTimeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  try {
    return await joinWithin(parts, { ...options, signal });
  } catch (error) {
    // The caller's own stop is passed on as it came.
    if (!deadline.aborted || options.signal?.aborted) throw error;
    throw new JoinRefusal('TIME_LIMIT', null, { cause: error });
  }
}

function joinWithin(parts: readonly PdfPart[], options: JoinOptions): Promise<Joined> {
  return withFolder(async (folder) => {
    const { files, pageCount } = await readParts(folder, parts, options);
    const args = ['--suppress-recovery', '--deterministic-id', '--empty', '--pages', ...files];
    await qpdf(folder, [...args, '--', 'joined.pdf'], options);
    const joined = join(folder, 'joined.pdf');
    await assertPlainFile(joined);
    return { pdf: await readFile(joined), pageCount };
  });
}
