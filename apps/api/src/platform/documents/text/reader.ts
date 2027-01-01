/**
 * Reads the text of an uploaded PDF in a process of its own. The file is untrusted: the process
 * gets no environment, no file, network or program beside its own code, a deadline and a memory
 * limit, from Node's permissions inside and the kernel outside (`platform/process/confine`), as
 * the overlay compositor does.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { confined, programFolder } from '../../process/confine.js';
import { permissionFlags, readablePaths } from '../overlay/permissions.js';
import type {
  DocumentText,
  TextLimits,
  TextReadErrorCode,
  TextRequest,
  TextResponse,
  TextSourceType,
} from './protocol.js';

export const DEFAULT_TEXT_LIMITS: TextLimits = {
  timeoutMs: 60_000,
  maxMemoryBytes: 768 * 1024 * 1024,
  maxSourceBytes: 256 * 1024 * 1024,
  maxPages: 2_000,
  maxPageChars: 100_000,
  maxTotalChars: 5_000_000,
  maxUnpackedBytes: 64 * 1024 * 1024,
};

export class TextReadError extends Error {
  override readonly name = 'TextReadError';

  constructor(readonly code: TextReadErrorCode) {
    super(`The text of the file was not read: ${code}.`);
  }
}

export interface TextReader {
  read(
    source: Uint8Array,
    options?: { readonly type?: TextSourceType; readonly signal?: AbortSignal },
  ): Promise<DocumentText>;
}

export interface TextReaderOptions {
  readonly limits?: TextLimits;
  /** The built entry by default. */
  readonly entry?: URL;
}

/** How the process ended, when it did not answer. */
function unanswered(code: number | null, signal: NodeJS.Signals | null): TextReadErrorCode {
  if (signal === 'SIGALRM') return 'TIME_LIMIT';
  if (signal === 'SIGTERM' || signal === 'SIGINT') return 'INTERRUPTED';
  return signal === 'SIGKILL' || signal === 'SIGABRT' || code === 134 ? 'MEMORY_LIMIT' : 'FAILED';
}

export function createTextReader({
  limits = DEFAULT_TEXT_LIMITS,
  entry = new URL('./text-child.js', import.meta.url),
}: TextReaderOptions = {}): TextReader {
  // One file at a time, however many ask: each run may take the whole memory limit.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const mine = last.then(run);
    // A failure is its caller's alone: the next run starts all the same.
    last = mine.catch(() => undefined);
    return mine;
  };

  async function readNow(
    source: Uint8Array,
    type: TextSourceType,
    caller?: AbortSignal,
  ): Promise<DocumentText> {
    // A caller that gave up while it waited starts nothing.
    caller?.throwIfAborted();
    if (source.length > limits.maxSourceBytes) throw new TextReadError('SOURCE_TOO_LARGE');
    const deadline = AbortSignal.timeout(limits.timeoutMs);
    const stop = caller === undefined ? deadline : AbortSignal.any([caller, deadline]);
    // The entry's folder and the watchdog it shares with the compositor.
    const shared = fileURLToPath(new URL('../overlay/', entry));
    const readable = [...readablePaths(entry), shared];
    const { command, args } = confined(
      process.execPath,
      [...permissionFlags(entry, [shared]), fileURLToPath(entry)],
      // '/proc/self': its own memory use, which the watchdog reads.
      { read: [programFolder(process.execPath), ...readable, '/proc/self'] },
    );
    const child = spawn(command, args, {
      env: {},
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });

    return new Promise((resolve, reject) => {
      let response: TextResponse | undefined;
      const kill = (): void => {
        child.kill('SIGKILL');
      };
      stop.addEventListener('abort', kill, { once: true });
      child.on('message', (message) => {
        response = message as TextResponse;
      });
      child.on('error', () => {
        kill();
        stop.removeEventListener('abort', kill);
        reject(new TextReadError('FAILED'));
      });
      child.on('close', (code, signal) => {
        stop.removeEventListener('abort', kill);
        if (response?.ok === true) resolve(response.value);
        else if (response !== undefined) reject(new TextReadError(response.code));
        else if (caller?.aborted === true) reject(caller.reason as Error);
        else if (deadline.aborted) reject(new TextReadError('TIME_LIMIT'));
        else reject(new TextReadError(unanswered(code, signal)));
      });
      const request: TextRequest = { ...limits, source, type };
      // A process that ends before it reads the request is reported by `close`.
      child.send(request, () => undefined);
    });
  }

  return {
    read: (source, { type = 'pdf', signal } = {}) => inTurn(() => readNow(source, type, signal)),
  };
}
