/**
 * The first reading of an upload. qpdf follows the file's cross-reference as viewers do and
 * writes it out afresh: one definition of each object, decoded streams without predictors, no
 * inline images. Everything after works on that rewrite.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OverlayError, type OverlayErrorCode } from './errors.js';

export interface QpdfOptions {
  readonly maxMemoryBytes: number;
  /** The rewrite is read into the API process, so it has a bound of its own. */
  readonly maxOutputBytes?: number;
  readonly timeoutMs: number;
  /** Absolute paths: the process gets no environment, so no search path either. */
  readonly qpdfPath?: string;
  readonly prlimitPath?: string;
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
  '--externalize-inline-images',
  '--ii-min-bytes=0',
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
  return code === 2 || code === WARNED ? 'SOURCE_DAMAGED' : 'FAILED';
}

function run(command: string, args: string[], cwd: string, stop: AbortSignal): Promise<Exit> {
  const child = spawn(command, args, {
    cwd,
    env: {},
    stdio: ['ignore', 'ignore', 'pipe'],
    signal: stop,
    killSignal: 'SIGKILL',
  });
  return new Promise((resolve, reject) => {
    let stderr = '';
    let failure: Error | undefined;
    child.stderr.on('data', (chunk: Buffer) => {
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

export async function rewriteSource(
  source: Uint8Array,
  {
    maxMemoryBytes,
    maxOutputBytes = 256 * 1024 * 1024,
    timeoutMs,
    qpdfPath = '/usr/bin/qpdf',
    prlimitPath = '/usr/bin/prlimit',
    signal: caller,
  }: QpdfOptions,
): Promise<Uint8Array> {
  caller?.throwIfAborted();
  const deadline = AbortSignal.timeout(timeoutMs);
  const stop = caller === undefined ? deadline : AbortSignal.any([caller, deadline]);
  const folder = await mkdtemp(join(tmpdir(), 'pm-pdf-'));
  try {
    await writeFile(join(folder, 'in.pdf'), source);
    const limits = [
      `--as=${String(maxMemoryBytes)}`,
      `--fsize=${String(maxOutputBytes)}`,
      `--cpu=${String(Math.ceil(timeoutMs / 1000))}`,
    ];
    const args = [...limits, '--', qpdfPath, ...REWRITE, 'in.pdf', 'out.pdf'];
    const exit = await run(prlimitPath, args, folder, stop).catch((cause: unknown) => {
      throw new OverlayError('FAILED', { cause });
    });
    caller?.throwIfAborted();
    if (deadline.aborted) throw new OverlayError('TIME_LIMIT');
    if (exit.code !== 0 && !(exit.code === WARNED && lossless(exit.stderr))) {
      // The message of qpdf can quote the file, so only how it ended is kept.
      const ended = `qpdf ended with ${String(exit.signal ?? exit.code)}`;
      throw new OverlayError(refusalOf(exit), { cause: new Error(ended) });
    }
    return await readFile(join(folder, 'out.pdf'));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
