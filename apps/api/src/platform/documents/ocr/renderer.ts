/**
 * Draws one page in a process of its own. The file is untrusted: the process gets no environment,
 * reads only its code, writes only the folder of the picture, and has a deadline and a memory limit
 * (`platform/process/confine`). It alone may load a native library, the canvas it draws on.
 */
import { spawn } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { confined, programFolder } from '../../process/confine.js';
import { permissionFlags, readablePaths } from '../overlay/permissions.js';
import type { RecogniseErrorCode, RenderRequest, RenderResponse } from './protocol.js';

/** `null` when the picture was written. */
export async function runRenderer(
  request: RenderRequest,
  entry: URL,
  stop: AbortSignal,
): Promise<RecogniseErrorCode | null> {
  const response = await askRenderer(request, entry, stop);
  return response.ok ? null : response.code;
}

/** The whole answer. A process that ends without one is answered for. */
export function askRenderer(
  request: RenderRequest,
  entry: URL,
  stop: AbortSignal,
): Promise<RenderResponse> {
  const folder = dirname(request.target);
  // The entry's folder and the watchdog it shares with the compositor.
  const shared = fileURLToPath(new URL('../overlay/', entry));
  const { command, args } = confined(
    process.execPath,
    [
      ...permissionFlags(entry, [shared]),
      '--allow-addons',
      `--allow-fs-write=${folder}`,
      fileURLToPath(entry),
    ],
    {
      // '/proc/self': its own memory use, which the watchdog reads.
      read: [programFolder(process.execPath), ...readablePaths(entry), shared, '/proc/self'],
      write: [folder],
    },
  );
  const child = spawn(command, args, {
    // The canvas library asks for a home folder; it gets the one folder it may write.
    env: { HOME: folder },
    serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });

  return new Promise((resolve) => {
    let response: RenderResponse | undefined;
    const fail = (code: RecogniseErrorCode): void => {
      resolve({ ok: false, code });
    };
    const kill = (): void => {
      child.kill('SIGKILL');
    };
    stop.addEventListener('abort', kill, { once: true });
    child.on('message', (message) => {
      response = message as RenderResponse;
    });
    child.on('error', () => {
      kill();
      stop.removeEventListener('abort', kill);
      fail('FAILED');
    });
    child.on('close', (code, signal) => {
      stop.removeEventListener('abort', kill);
      if (response !== undefined) resolve(response);
      else if (signal === 'SIGALRM') fail('TIME_LIMIT');
      else if (signal === 'SIGTERM' || signal === 'SIGINT') fail('INTERRUPTED');
      else if (signal === 'SIGKILL' || signal === 'SIGABRT' || code === 134) {
        fail('MEMORY_LIMIT');
      } else fail('FAILED');
    });
    // A process that ends before it reads the request is reported by `close`.
    child.send(request, () => undefined);
  });
}
