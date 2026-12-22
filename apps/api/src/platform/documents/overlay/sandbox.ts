/**
 * Runs the compositor in a process of its own for every file. An uploaded PDF is untrusted: the
 * process gets no environment (so no password or key), no file, network or program, a deadline
 * and a memory limit.
 */
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { ComposeJob } from './compose.js';
import { OverlayError } from './errors.js';
import { permissionFlags } from './permissions.js';
import type { Size } from './placement.js';
import type { OverlayRequest, OverlayResponse, OverlayWork } from './protocol.js';
import { rewriteSource } from './qpdf.js';

export interface OverlayLimits {
  readonly timeoutMs: number;
  /** Resident memory of the whole process, the runtime included. */
  readonly maxMemoryBytes: number;
}

export const DEFAULT_OVERLAY_LIMITS: OverlayLimits = {
  timeoutMs: 30_000,
  maxMemoryBytes: 768 * 1024 * 1024,
};

export interface OverlayCompositor {
  /** The copy of an upload that is reviewed, marked, stamped and signed. */
  canonicalize(source: Uint8Array, signal?: AbortSignal): Promise<Uint8Array>;
  pageFrames(canonical: Uint8Array, signal?: AbortSignal): Promise<Size[]>;
  compose(job: ComposeJob, signal?: AbortSignal): Promise<Uint8Array>;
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
  if (signal === 'SIGTERM') return new OverlayError('TIME_LIMIT', { cause: ended });
  const outOfMemory = signal === 'SIGKILL' || signal === 'SIGABRT' || code === 134;
  return new OverlayError(outOfMemory ? 'MEMORY_LIMIT' : 'FAILED', { cause: ended });
}

export function createOverlayCompositor({
  limits = DEFAULT_OVERLAY_LIMITS,
  entry = new URL('./compose-child.js', import.meta.url),
  qpdfPath,
}: CompositorOptions = {}): OverlayCompositor {
  const execArgv = permissionFlags(entry);

  async function run(work: OverlayWork, caller?: AbortSignal): Promise<Size[] | Uint8Array> {
    caller?.throwIfAborted();
    const deadline = AbortSignal.timeout(limits.timeoutMs);
    const stop = caller === undefined ? deadline : AbortSignal.any([caller, deadline]);
    const child = fork(fileURLToPath(entry), {
      env: {},
      execArgv,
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
            reject(new OverlayError(response.code, { cause: new Error(response.causeName) }));
          } else if (caller?.aborted === true) reject(caller.reason as Error);
          else if (deadline.aborted) reject(new OverlayError('TIME_LIMIT'));
          else reject(unanswered(code, signal));
        });
      });
      const request: OverlayRequest = { ...work, ...limits };
      // A process that ends before it reads the request is reported by `close`.
      child.send(request, () => undefined);
    });
  }

  return {
    canonicalize: async (source, signal) => {
      const rewritten = await rewriteSource(source, {
        ...limits,
        ...(qpdfPath !== undefined && { qpdfPath }),
        signal,
      });
      return run({ kind: 'flatten', rewritten }, signal) as Promise<Uint8Array>;
    },
    pageFrames: (source, signal) => run({ kind: 'frames', source }, signal) as Promise<Size[]>,
    compose: (job, signal) => run({ kind: 'compose', job }, signal) as Promise<Uint8Array>,
  };
}
