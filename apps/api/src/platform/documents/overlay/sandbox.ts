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
import type { OverlayRequest, OverlayResponse } from './protocol.js';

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
  pageFrames(source: Uint8Array, signal?: AbortSignal): Promise<Size[]>;
  compose(job: ComposeJob, signal?: AbortSignal): Promise<Uint8Array>;
}

export interface CompositorOptions {
  readonly limits?: OverlayLimits;
  /** The built entry by default. Tests run it from source. */
  readonly entry?: URL;
}

type Work =
  | { readonly kind: 'frames'; readonly source: Uint8Array }
  | { readonly kind: 'compose'; readonly job: ComposeJob };

/** A process killed by the watchdog or the system, or aborted by V8, ran out of memory. */
const outOfMemory = (code: number | null, signal: NodeJS.Signals | null): boolean =>
  signal === 'SIGKILL' || signal === 'SIGABRT' || code === 134;

export function createOverlayCompositor({
  limits = DEFAULT_OVERLAY_LIMITS,
  entry = new URL('./compose-child.js', import.meta.url),
}: CompositorOptions = {}): OverlayCompositor {
  const execArgv = permissionFlags(entry);

  function run(work: Work, caller?: AbortSignal): Promise<Size[] | Uint8Array> {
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
      const kill = (): void => void child.kill('SIGKILL');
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
          else reject(new OverlayError(outOfMemory(code, signal) ? 'MEMORY_LIMIT' : 'FAILED'));
        });
      });
      const request: OverlayRequest = { ...work, maxMemoryBytes: limits.maxMemoryBytes };
      // A process that ends before it reads the request is reported by `close`.
      child.send(request, () => undefined);
    });
  }

  return {
    pageFrames: (source, signal) => run({ kind: 'frames', source }, signal) as Promise<Size[]>,
    compose: (job, signal) => run({ kind: 'compose', job }, signal) as Promise<Uint8Array>,
  };
}
