/**
 * The `INSTREAM` command of clamd. The engine is a separate program (GPL-2.0) in its own
 * unmodified container; this only talks to it over a socket, and streams, so a file is never held
 * whole. Every way of not getting a clear answer is a {@link ScanFailedError}: fail closed.
 */
import { once } from 'node:events';
import { connect, type Socket } from 'node:net';
import { ScanFailedError, type ScanVerdict } from './virus-scanner.js';

export interface ClamdOptions {
  readonly host: string;
  readonly port: number;
  /** Longest silence on the connection before the scan is given up. */
  readonly idleTimeoutMs: number;
}

/** A clamd answer is one short line; anything longer is not clamd. */
const MAX_REPLY_BYTES = 4_096;

export async function instreamScan(
  options: ClamdOptions,
  content: AsyncIterable<Uint8Array>,
): Promise<ScanVerdict> {
  const socket = connect({ host: options.host, port: options.port });
  const reply = readReply(socket, options.idleTimeoutMs);
  // Observed below; this stops an early failure from counting as unhandled while we still send.
  reply.catch(() => undefined);
  try {
    await once(socket, 'connect').catch((error: unknown) => {
      throw new ScanFailedError('unreachable', { cause: error });
    });
    await send(socket, content, reply);
    return verdictOf(await reply);
  } finally {
    socket.destroy();
  }
}

async function send(
  socket: Socket,
  content: AsyncIterable<Uint8Array>,
  reply: Promise<string>,
): Promise<void> {
  const write = async (bytes: Uint8Array): Promise<void> => {
    // A full buffer waits for the engine to drain it, unless the connection ends first.
    if (!socket.write(bytes) && !socket.destroyed) {
      await Promise.race([once(socket, 'drain'), reply]);
    }
  };
  await write(Buffer.from('zINSTREAM\0'));
  try {
    for await (const chunk of content) {
      // An empty chunk would end the stream early and pass a truncated file.
      if (chunk.byteLength === 0) {
        continue;
      }
      const length = Buffer.alloc(4);
      length.writeUInt32BE(chunk.byteLength);
      await write(length);
      await write(chunk);
      // The engine answered or the line died before the end: nothing more to send.
      if (socket.destroyed || socket.readableEnded) {
        return;
      }
    }
  } catch (error) {
    if (error instanceof ScanFailedError) {
      throw error;
    }
    throw new ScanFailedError('read_failed', { cause: error });
  }
  await write(Buffer.alloc(4));
}

function readReply(socket: Socket, idleTimeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const settle = (): void => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    socket.setTimeout(idleTimeoutMs, () => {
      reject(new ScanFailedError('timeout'));
      socket.destroy();
    });
    socket.on('data', (data: Buffer) => {
      chunks.push(data);
      size += data.length;
      if (data.includes(0) || size > MAX_REPLY_BYTES) {
        settle();
      }
    });
    socket.on('error', (error) => {
      reject(new ScanFailedError('engine_error', { cause: error }));
    });
    socket.on('close', settle);
  });
}

function verdictOf(reply: string): ScanVerdict {
  const line = reply.split('\0')[0] ?? '';
  if (line === 'stream: OK') {
    return { outcome: 'clean' };
  }
  const signature = /^stream: (\S+) FOUND$/.exec(line)?.[1];
  if (signature === undefined) {
    throw new ScanFailedError('engine_error');
  }
  // With AlertEncrypted and AlertExceedsMax on, clamd reports what it could not look into as a
  // "finding". Neither is malware, and neither is clean.
  if (signature.startsWith('Heuristics.Encrypted.')) {
    throw new ScanFailedError('encrypted');
  }
  if (signature.startsWith('Heuristics.Limits.Exceeded')) {
    throw new ScanFailedError('over_limit');
  }
  return { outcome: 'infected', signature };
}
