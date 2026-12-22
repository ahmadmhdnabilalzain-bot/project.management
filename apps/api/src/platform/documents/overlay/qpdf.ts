/**
 * The first reading of an upload. qpdf follows the file's cross-reference as viewers do and
 * writes it out afresh: one definition of each object, decoded streams without predictors.
 * Everything after works on that rewrite.
 */
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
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

/** One run of qpdf in `folder`, with the limits; returns only when nothing was left out. */
async function qpdf(folder: string, args: string[], options: QpdfOptions): Promise<void> {
  const {
    maxMemoryBytes,
    maxOutputBytes = 256 * 1024 * 1024,
    timeoutMs,
    qpdfPath = '/usr/bin/qpdf',
    prlimitPath = '/usr/bin/prlimit',
    signal: caller,
  } = options;
  const deadline = AbortSignal.timeout(timeoutMs);
  const stop = caller === undefined ? deadline : AbortSignal.any([caller, deadline]);
  const limits = [
    `--as=${String(maxMemoryBytes)}`,
    `--fsize=${String(maxOutputBytes)}`,
    `--cpu=${String(Math.ceil(timeoutMs / 1000))}`,
  ];
  const command = [...limits, '--', qpdfPath, ...args];
  const exit = await run(prlimitPath, command, folder, stop).catch((cause: unknown) => {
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

/** Calls `use` with the path of the rewrite, which is removed when `use` is done. */
export async function withRewrite<Result>(
  source: Uint8Array,
  options: QpdfOptions,
  use: (rewritten: string) => Promise<Result>,
): Promise<Result> {
  options.signal?.throwIfAborted();
  return withFolder(async (folder) => {
    await writeFile(join(folder, 'in.pdf'), source);
    await qpdf(folder, [...REWRITE, 'in.pdf', 'out.pdf'], options);
    return use(join(folder, 'out.pdf'));
  });
}

/** The two lines of qpdf's listing that say an object is referred to and is not in the file. */
const OBJECT_LINE = /^ {6}"obj:\d+ \d+ R": \{$/;
const ABSENT_LINE = '        "value": null';

/**
 * Refuses a file that refers to an object it does not hold: a drawing, an image or a mark that is
 * gone. The rewrite drops such a reference without a word, so it is looked for in qpdf's listing
 * of the upload, which is read line by line: a text in the file cannot start a line of it.
 */
export async function assertNothingAbsent(rewritten: string, options: QpdfOptions): Promise<void> {
  const folder = dirname(rewritten);
  const listing = ['--suppress-recovery', '--json=2', '--json-key=qpdf', '--json-stream-data=none'];
  await qpdf(folder, [...listing, 'in.pdf', 'objects.json'], options);
  const lines = createInterface({ input: createReadStream(join(folder, 'objects.json')) });
  let inObject = false;
  try {
    for await (const line of lines) {
      if (inObject && line === ABSENT_LINE) {
        throw new OverlayError('SOURCE_DAMAGED', {
          cause: new Error('the file refers to an object that it does not hold'),
        });
      }
      inObject = OBJECT_LINE.test(line);
    }
  } finally {
    lines.close();
  }
}
