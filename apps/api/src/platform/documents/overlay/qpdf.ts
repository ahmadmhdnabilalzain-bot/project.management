/**
 * The first reading of an upload. qpdf follows the file's cross-reference as viewers do and
 * writes it out afresh: one definition of each object, decoded streams without predictors.
 * Everything after works on that rewrite.
 */
import { spawn } from 'node:child_process';
import { lstat, open, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { confined } from '../../process/confine.js';
import { OverlayError, type OverlayErrorCode } from './errors.js';
import { withFolder } from './workspace.js';

export interface QpdfOptions {
  readonly maxMemoryBytes: number;
  /** The rewrite is read into the API process, so it has a bound of its own. */
  readonly maxOutputBytes?: number;
  readonly timeoutMs: number;
  /** Absolute paths: the process gets no environment, so no search path either. */
  readonly qpdfPath?: string;
  readonly prlimitPath?: string;
  /** How the program is confined. Only a test of this wrapper puts something else here. */
  readonly launch?: typeof confined;
  readonly signal?: AbortSignal | undefined;
}

const REWRITE = [
  // A damaged file is refused, not guessed at.
  '--suppress-recovery',
  '--decode-level=generalized',
  '--recompress-flate',
  '--compress-streams=y',
  '--object-streams=disable',
  '--coalesce-contents',
  '--deterministic-id',
];
/** qpdf's exit status when it wrote the file and had something to remark. */
const WARNED = 3;
/**
 * A warning usually means that qpdf left something out, such as a drawing it could not find. This
 * one does not: it gives a page that is listed twice a copy of its own.
 */
const HARMLESS =
  /^WARNING: in\.pdf, .*: kid \d+ \(from 0\) appears more than once in the pages tree; creating a new page object as a copy$/;
/** A file that makes qpdf say more than this is refused without reading the rest. */
const STDERR_LIMIT = 64 * 1024;

const lossless = (stderr: string): boolean =>
  stderr.length < STDERR_LIMIT &&
  stderr.split('\n').every((line) => !line.startsWith('WARNING:') || HARMLESS.test(line));

interface Exit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stderr: string;
}

function refusalOf({ code, signal, stderr }: Exit): OverlayErrorCode {
  if (stderr.includes('invalid password')) return 'SOURCE_ENCRYPTED';
  if (stderr.includes('bad_alloc') || signal === 'SIGKILL' || signal === 'SIGXFSZ') {
    return 'MEMORY_LIMIT';
  }
  if (signal === 'SIGXCPU') return 'TIME_LIMIT';
  // Stopped from outside, as at a shutdown: nothing is wrong with the file.
  if (signal === 'SIGTERM' || signal === 'SIGINT') return 'INTERRUPTED';
  return code === 2 || code === WARNED ? 'SOURCE_DAMAGED' : 'FAILED';
}

function run(
  command: string,
  args: string[],
  cwd: string,
  stop: AbortSignal,
  stdout: number | 'ignore',
): Promise<Exit> {
  const child = spawn(command, args, {
    cwd,
    env: {},
    stdio: ['ignore', stdout, 'pipe'],
    signal: stop,
    killSignal: 'SIGKILL',
  });
  return new Promise((resolve, reject) => {
    let stderr = '';
    let failure: Error | undefined;
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(0, STDERR_LIMIT);
    });
    child.on('error', (error) => {
      failure = error;
    });
    child.on('close', (code, signal) => {
      // An abort is reported as an error too; the caller reads it from its own signal.
      if (failure !== undefined && !stop.aborted) reject(failure);
      else resolve({ code, signal, stderr });
    });
  });
}

/** One run of qpdf in `folder`, with the limits; returns only when nothing was left out. */
async function qpdf(
  folder: string,
  args: string[],
  options: QpdfOptions,
  stdout: number | 'ignore' = 'ignore',
): Promise<void> {
  const {
    maxMemoryBytes,
    maxOutputBytes = 256 * 1024 * 1024,
    timeoutMs,
    qpdfPath = '/usr/bin/qpdf',
    prlimitPath = '/usr/bin/prlimit',
    launch = confined,
    signal: caller,
  } = options;
  const deadline = AbortSignal.timeout(timeoutMs);
  const stop = caller === undefined ? deadline : AbortSignal.any([caller, deadline]);
  const limits = [
    `--as=${String(maxMemoryBytes)}`,
    `--fsize=${String(maxOutputBytes)}`,
    `--cpu=${String(Math.ceil(timeoutMs / 1000))}`,
  ];
  // Its own folder to read and write; nothing else, no connection, no other process.
  const inside = launch(qpdfPath, args, { write: [folder] });
  const command = [...limits, '--', inside.command, ...inside.args];
  const exit = await run(prlimitPath, command, folder, stop, stdout).catch((cause: unknown) => {
    throw new OverlayError('FAILED', { cause });
  });
  caller?.throwIfAborted();
  if (deadline.aborted) throw new OverlayError('TIME_LIMIT');
  if (exit.code !== 0 && !(exit.code === WARNED && lossless(exit.stderr))) {
    // The message of qpdf can quote the file, so only how it ended is kept.
    const ended = `qpdf ended with ${String(exit.signal ?? exit.code)}`;
    throw new OverlayError(refusalOf(exit), { cause: new Error(ended) });
  }
}

async function assertPlainFile(path: string): Promise<void> {
  const found = await lstat(path).catch((cause: unknown) => {
    throw new OverlayError('FAILED', { cause });
  });
  if (!found.isFile()) throw new OverlayError('FAILED');
}

export interface Rewrite {
  readonly rewritten: string;
  readonly upload: string;
  /** The upload's live objects and its trailer, as qpdf reads its cross-reference. */
  readonly xref: string;
}

/** Calls `use` with the paths of one upload's files, which are removed when `use` is done. */
export async function withRewrite<Result>(
  source: Uint8Array,
  options: QpdfOptions,
  use: (files: Rewrite) => Promise<Result>,
): Promise<Result> {
  options.signal?.throwIfAborted();
  return withFolder(async (folder) => {
    await writeFile(join(folder, 'in.pdf'), source);
    await qpdf(folder, [...REWRITE, 'in.pdf', 'out.pdf'], options);
    // A file, not a pipe: the size limit applies to it.
    // Made here and new: a link left by the first run under this name is not written through.
    const listing = await open(join(folder, 'xref.txt'), 'wx').catch((cause: unknown) => {
      throw new OverlayError('FAILED', { cause });
    });
    try {
      await qpdf(
        folder,
        ['--suppress-recovery', '--show-xref', '--show-object=trailer', 'in.pdf'],
        options,
        listing.fd,
      );
    } finally {
      await listing.close();
    }
    // What is read from here on is a plain file, not a link or a pipe qpdf left in its place.
    for (const name of ['in.pdf', 'out.pdf', 'xref.txt']) await assertPlainFile(join(folder, name));
    return use({
      rewritten: join(folder, 'out.pdf'),
      upload: join(folder, 'in.pdf'),
      xref: join(folder, 'xref.txt'),
    });
  });
}

/**
 * One PDF with the pages of `parts`, in their order: pages only, so bookmarks and other things of a
 * whole document are left behind. A part that qpdf cannot read in full fails the join. The parts are
 * our own documents and copies, never an upload as it came; their sizes are the caller's to bound.
 */
export async function joinPdfs(
  parts: readonly Uint8Array[],
  options: QpdfOptions,
): Promise<Uint8Array> {
  if (parts.length === 0) throw new Error('A PDF is joined from at least one part.');
  options.signal?.throwIfAborted();
  return withFolder(async (folder) => {
    const names = parts.map((_, index) => `part-${String(index)}.pdf`);
    for (const [index, part] of parts.entries()) {
      await writeFile(join(folder, `part-${String(index)}.pdf`), part);
    }
    const args = ['--suppress-recovery', '--deterministic-id', '--empty', '--pages', ...names];
    await qpdf(folder, [...args, '--', 'joined.pdf'], options);
    const joined = join(folder, 'joined.pdf');
    await assertPlainFile(joined);
    return readFile(joined);
  });
}
