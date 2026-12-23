/**
 * One DXF file to one PDF (`apps/api/cad-converter`), in a process of its own for each file: no
 * environment to speak of, a limit on memory, output and time, and only its own files, without a
 * connection or another program (`platform/process/confine`).
 */
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { confined, programFolder } from '../../process/confine.js';
import { HelperFileError, readHelperFile } from '../../process/helper-file.js';
import { withFolder } from '../overlay/workspace.js';

export const CAD_FAILURES = [
  'SOURCE_UNREADABLE',
  'NOTHING_TO_DRAW',
  'TOO_LARGE',
  'TIME_LIMIT',
  'INTERRUPTED',
  'FAILED',
] as const;
export type CadFailure = (typeof CAD_FAILURES)[number];

export class CadError extends Error {
  constructor(
    readonly code: CadFailure,
    options?: ErrorOptions,
  ) {
    super(`The drawing could not be converted: ${code}`, options);
    this.name = 'CadError';
  }
}

const reportSchema = z.object({
  pages: z.array(
    z.object({
      name: z.string(),
      widthMm: z.number(),
      heightMm: z.number(),
      /** `fitted`: a drawing with no paper layout, which has no scale. */
      scale: z.enum(['as-drawn', 'fitted']),
    }),
  ),
  problems: z.array(z.object({ kind: z.string(), name: z.string(), count: z.number() })),
});

export type CadReport = z.infer<typeof reportSchema>;
export interface ConvertedDrawing extends CadReport {
  readonly pdf: Uint8Array;
}

export interface DxfConverterOptions {
  /** The interpreter that has `requirements.txt` installed. An absolute path. */
  readonly pythonPath: string;
  readonly fontDirectory: string;
  readonly scriptPath?: string;
  readonly prlimitPath?: string;
  readonly timeoutMs?: number;
  /** Address space, which for this program is well above the memory it uses. */
  readonly maxAddressBytes?: number;
  readonly maxOutputBytes?: number;
}

/** The report holds 500 names at most, of 120 characters each. */
const MAX_REPORT_BYTES = 1024 * 1024;
const SCRIPT = fileURLToPath(new URL('../../../../cad-converter/convert_dxf.py', import.meta.url));
/** What `convert_dxf.py` exits with when the file is the reason. */
const REFUSALS: Readonly<Record<number, CadFailure>> = {
  2: 'SOURCE_UNREADABLE',
  3: 'NOTHING_TO_DRAW',
  4: 'TOO_LARGE',
};

interface Exit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

function failureOf({ code, signal }: Exit): CadFailure {
  if (signal === 'SIGXCPU') return 'TIME_LIMIT';
  if (signal === 'SIGKILL' || signal === 'SIGXFSZ' || signal === 'SIGABRT') return 'TOO_LARGE';
  // Stopped from outside, as at a shutdown: nothing is wrong with the file.
  if (signal === 'SIGTERM' || signal === 'SIGINT') return 'INTERRUPTED';
  return REFUSALS[code ?? -1] ?? 'FAILED';
}

function run(command: string, args: string[], cwd: string, stop: AbortSignal): Promise<Exit> {
  const child = spawn(command, args, {
    cwd,
    // Only what keeps the libraries inside the folder and on one thread.
    env: { HOME: cwd, MPLCONFIGDIR: cwd, XDG_CACHE_HOME: cwd, OPENBLAS_NUM_THREADS: '1' },
    // Nothing the program prints is kept: it could quote the file.
    stdio: 'ignore',
    signal: stop,
    killSignal: 'SIGKILL',
  });
  return new Promise((resolve, reject) => {
    let failure: Error | undefined;
    child.on('error', (error) => {
      failure = error;
    });
    child.on('close', (code, signal) => {
      // An abort is reported as an error too; the caller reads it from its own signal.
      if (failure !== undefined && !stop.aborted) reject(failure);
      else resolve({ code, signal });
    });
  });
}

export function createDxfConverter({
  pythonPath,
  fontDirectory,
  scriptPath = SCRIPT,
  prlimitPath = '/usr/bin/prlimit',
  timeoutMs = 120_000,
  maxAddressBytes = 1024 * 1024 * 1024,
  maxOutputBytes = 256 * 1024 * 1024,
}: DxfConverterOptions) {
  return async function convert(
    source: Uint8Array,
    signal?: AbortSignal,
  ): Promise<ConvertedDrawing> {
    signal?.throwIfAborted();
    return withFolder(async (folder) => {
      await writeFile(join(folder, 'in.dxf'), source);
      const deadline = AbortSignal.timeout(timeoutMs);
      const stop = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);
      const python = confined(
        pythonPath,
        [
          // Nothing from the environment or the user's folder is loaded, and nothing is written.
          '-E',
          '-s',
          '-B',
          scriptPath,
          'in.dxf',
          'out.pdf',
          'report.json',
          fontDirectory,
        ],
        {
          // The environment of `requirements.txt` and the interpreter it was made from.
          read: [
            dirname(dirname(pythonPath)),
            programFolder(pythonPath),
            dirname(scriptPath),
            fontDirectory,
          ],
          write: [folder],
        },
      );
      const args = [
        `--as=${String(maxAddressBytes)}`,
        `--fsize=${String(maxOutputBytes)}`,
        `--cpu=${String(Math.ceil(timeoutMs / 1000))}`,
        '--',
        python.command,
        ...python.args,
      ];
      const exit = await run(prlimitPath, args, folder, stop).catch((cause: unknown) => {
        throw new CadError('FAILED', { cause });
      });
      signal?.throwIfAborted();
      if (deadline.aborted) throw new CadError('TIME_LIMIT');
      if (exit.code !== 0) {
        const ended = `the converter ended with ${String(exit.signal ?? exit.code)}`;
        throw new CadError(failureOf(exit), { cause: new Error(ended) });
      }
      const taken = (name: string, maxBytes: number) =>
        readHelperFile(join(folder, name), maxBytes).catch((cause: unknown) => {
          const isLarge = cause instanceof HelperFileError && cause.tooLarge;
          throw new CadError(isLarge ? 'TOO_LARGE' : 'FAILED', { cause });
        });
      const report = reportSchema.parse(
        JSON.parse((await taken('report.json', MAX_REPORT_BYTES)).toString('utf8')),
      );
      return { ...report, pdf: await taken('out.pdf', maxOutputBytes) };
    });
  };
}
