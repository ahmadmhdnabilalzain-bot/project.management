/**
 * Runs the compositor in a process of its own for every file. An uploaded PDF is untrusted: the
 * process gets no environment (so no password or key), no file, network or program, a deadline
 * and a memory limit. Node's permissions say so inside the process, and the kernel says so from
 * outside it (`platform/process/confine`).
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { confined, programFolder } from '../../process/confine.js';
import type { ComposeJob } from './compose.js';
import { OverlayError } from './errors.js';
import { permissionFlags, readablePaths } from './permissions.js';
import type { PrintCopy, PrintJob } from './print-copy.js';
import type { Size } from './placement.js';
import type { Canonical } from './flatten.js';
import type { OverlayRequest, OverlayResponse, OverlayValue, OverlayWork } from './protocol.js';
import { withRewrite } from './qpdf.js';
import type { RawSheet } from './sheet-words.js';
import { sweepAbandoned } from './workspace.js';

export interface OverlayLimits {
  readonly timeoutMs: number;
  /** Resident memory of the whole process, the runtime included. */
  readonly maxMemoryBytes: number;
  /** The largest file that is returned: the API process holds it. */
  readonly maxOutputBytes?: number;
}

export const DEFAULT_OVERLAY_LIMITS: OverlayLimits = {
  timeoutMs: 30_000,
  maxMemoryBytes: 768 * 1024 * 1024,
  maxOutputBytes: 256 * 1024 * 1024,
};

export interface OverlayCompositor {
  /** The copy of an upload that is reviewed, marked, stamped and signed. */
  canonicalize(source: Uint8Array, signal?: AbortSignal): Promise<Canonical>;
  pageFrames(canonical: Uint8Array, signal?: AbortSignal): Promise<Size[]>;
  compose(job: ComposeJob, signal?: AbortSignal): Promise<Uint8Array>;
}

/** Makes one person's controlled print copy (print-copy.ts). */
export interface PrintCompositor {
  printCopy(job: PrintJob, signal?: AbortSignal): Promise<PrintCopy>;
}

/** Reads where the text of each sheet stands. */
export interface SheetTextReader {
  sheetWords(source: Uint8Array, maxPages: number, signal?: AbortSignal): Promise<RawSheet[]>;
}

export interface CompositorOptions {
  readonly limits?: OverlayLimits;
  /** The built entry by default. */
  readonly entry?: URL;
  readonly qpdfPath?: string;
}

/** How the process ended, when it did not answer. */
function unanswered(code: number | null, signal: NodeJS.Signals | null): OverlayError {
  const ended = new Error(`the compositor ended with ${String(signal ?? code)}`);
  // The watchdog's own deadline, or V8 and the system running out of memory.
  if (signal === 'SIGALRM') return new OverlayError('TIME_LIMIT', { cause: ended });
  // Stopped from outside, as at a shutdown: nothing is wrong with the file.
  if (signal === 'SIGTERM' || signal === 'SIGINT') {
    return new OverlayError('INTERRUPTED', { cause: ended });
  }
  const outOfMemory = signal === 'SIGKILL' || signal === 'SIGABRT' || code === 134;
  return new OverlayError(outOfMemory ? 'MEMORY_LIMIT' : 'FAILED', { cause: ended });
}

export function createOverlayCompositor({
  limits = DEFAULT_OVERLAY_LIMITS,
  entry = new URL('./compose-child.js', import.meta.url),
  qpdfPath,
}: CompositorOptions = {}): OverlayCompositor & PrintCompositor & SheetTextReader {
  const { maxOutputBytes = 256 * 1024 * 1024 } = limits;
  let swept: Promise<void> | undefined;

  /** Once, before the first file: what a killed process left behind. */
  const sweep = (): Promise<void> => {
    swept ??= sweepAbandoned().catch((error: unknown) => {
      swept = undefined;
      throw new OverlayError('FAILED', { cause: error });
    });
    return swept;
  };

  async function run(
    work: OverlayWork,
    caller?: AbortSignal,
    readable: readonly string[] = [],
  ): Promise<OverlayValue> {
    caller?.throwIfAborted();
    const deadline = AbortSignal.timeout(limits.timeoutMs);
    const stop = caller === undefined ? deadline : AbortSignal.any([caller, deadline]);
    const script = fileURLToPath(entry);
    const { command, args } = confined(
      process.execPath,
      [...permissionFlags(entry, readable), script],
      {
        read: [
          programFolder(process.execPath),
          ...readablePaths(entry),
          ...readable,
          // Its own memory use, which the watchdog reads.
          '/proc/self',
        ],
      },
    );
    const child = spawn(command, args, {
      env: {},
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });

    return new Promise((resolve, reject) => {
      let response: OverlayResponse | undefined;
      const kill = (): void => {
        child.kill('SIGKILL');
      };
      stop.addEventListener('abort', kill, { once: true });
      const settle = (outcome: () => void): void => {
        stop.removeEventListener('abort', kill);
        outcome();
      };

      child.on('message', (message) => {
        response = message as OverlayResponse;
      });
      child.on('error', (cause) => {
        kill();
        settle(() => {
          reject(new OverlayError('FAILED', { cause }));
        });
      });
      child.on('close', (code, signal) => {
        settle(() => {
          if (response?.ok === true) resolve(response.value);
          else if (response !== undefined) {
            const cause = new Error(response.detail ?? response.causeName);
            reject(new OverlayError(response.code, { cause }));
          } else if (caller?.aborted === true) reject(caller.reason as Error);
          else if (deadline.aborted) reject(new OverlayError('TIME_LIMIT'));
          else reject(unanswered(code, signal));
        });
      });
      const request: OverlayRequest = { ...work, ...limits, maxOutputBytes };
      // A process that ends before it reads the request is reported by `close`.
      child.send(request, () => undefined);
    });
  }

  return {
    canonicalize: async (source, signal) => {
      await sweep();
      const options = {
        ...limits,
        maxOutputBytes,
        ...(qpdfPath !== undefined && { qpdfPath }),
        signal,
      };
      return withRewrite(source, options, async (files) => {
        const work = { kind: 'flatten', ...files } as const;
        const result = await run(work, signal, [files.rewritten, files.upload, files.xref]);
        return result as Canonical;
      });
    },
    pageFrames: (source, signal) => run({ kind: 'frames', source }, signal) as Promise<Size[]>,
    compose: (job, signal) => run({ kind: 'compose', job }, signal) as Promise<Uint8Array>,
    printCopy: (job, signal) => run({ kind: 'print', job }, signal) as Promise<PrintCopy>,
    sheetWords: (source, maxPages, signal) =>
      run({ kind: 'words', source, maxPages }, signal) as Promise<RawSheet[]>,
  };
}
