/**
 * Tesseract (Apache-2.0, with its Arabic and English data) reads one picture, on this server, in a
 * confined process with a deadline and a memory limit. Nothing is sent anywhere.
 */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { confined, programFolder } from '../../process/confine.js';
import { readHelperFile } from '../../process/helper-file.js';
import type { RecogniseErrorCode } from './protocol.js';

/** Arabic first: with English first a short Arabic line can come out as Latin signs. */
export const OCR_LANGUAGES = ['ara', 'eng'] as const;

/** Without it Tesseract 5.5 takes whole Arabic lines for noise and leaves them out (README). */
const KEEP_ARABIC_LINES = 'textord_noise_rejrows=0';

export interface TesseractOptions {
  /** An absolute path. */
  readonly tesseractPath: string;
  readonly timeoutMs: number;
  /** Dots to the inch of the picture, which a PNG without that mark does not say. */
  readonly dpi: number;
  readonly maxAddressBytes: number;
  /** The text of one page; a page holds a few kilobytes. */
  readonly maxOutputBytes: number;
  readonly prlimitPath?: string;
}

export async function readPicture(
  folder: string,
  picture: string,
  { tesseractPath, prlimitPath = '/usr/bin/prlimit', ...limits }: TesseractOptions,
  stop: AbortSignal,
): Promise<{ readonly text: string } | { readonly code: RecogniseErrorCode }> {
  const program = confined(
    tesseractPath,
    [
      picture,
      join(folder, 'out'),
      ...['-l', OCR_LANGUAGES.join('+'), '--dpi', String(limits.dpi), '-c', KEEP_ARABIC_LINES],
    ],
    { read: [programFolder(tesseractPath)], write: [folder] },
  );
  const child = spawn(
    prlimitPath,
    [
      `--as=${String(limits.maxAddressBytes)}`,
      `--fsize=${String(limits.maxOutputBytes)}`,
      `--cpu=${String(Math.ceil(limits.timeoutMs / 1000))}`,
      '--',
      program.command,
      ...program.args,
    ],
    {
      cwd: folder,
      // One thread: pages are read one at a time, and the server has other work.
      env: { HOME: folder, OMP_THREAD_LIMIT: '1' },
      // Nothing the program prints is kept: it could quote the file.
      stdio: 'ignore',
      signal: stop,
      killSignal: 'SIGKILL',
    },
  );
  const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
    (resolve) => {
      let failed = false;
      child.on('error', () => {
        failed = true;
      });
      child.on('close', (code, signal) => {
        // An abort is reported as an error too; the caller reads it from its own signal.
        resolve(failed && !stop.aborted ? { code: null, signal: null } : { code, signal });
      });
    },
  );
  if (exit.signal === 'SIGXCPU') return { code: 'TIME_LIMIT' };
  if (exit.signal === 'SIGTERM' || exit.signal === 'SIGINT') return { code: 'INTERRUPTED' };
  if (exit.signal === 'SIGKILL' || exit.signal === 'SIGABRT') return { code: 'MEMORY_LIMIT' };
  if (exit.code !== 0) return { code: 'FAILED' };
  const out = await readHelperFile(join(folder, 'out.txt'), limits.maxOutputBytes);
  return { text: out.toString('utf8') };
}
