import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { instreamScan } from './clamd-client.js';
import { ScanFailedError } from './virus-scanner.js';

let server: Server | undefined;
const sockets: Socket[] = [];

/** A stand-in for clamd: records what arrives and answers once the zero-length chunk is in. */
async function fakeClamd(reply: string | null): Promise<{ port: number; received: () => Buffer }> {
  const chunks: Buffer[] = [];
  server = createServer((socket) => {
    sockets.push(socket);
    socket.on('error', () => undefined);
    socket.on('data', (data: Buffer) => {
      chunks.push(data);
      const all = Buffer.concat(chunks);
      if (reply !== null && all.subarray(-4).equals(Buffer.alloc(4))) {
        socket.end(reply);
      }
    });
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('no port');
  }
  return { port: address.port, received: () => Buffer.concat(chunks) };
}

afterEach(() => {
  sockets.splice(0).forEach((socket) => socket.destroy());
  server?.close();
  server = undefined;
});

// eslint-disable-next-line @typescript-eslint/require-await
async function* body(...parts: string[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) {
    yield Buffer.from(part);
  }
}

const options = (port: number) => ({ host: '127.0.0.1', port, idleTimeoutMs: 300 });
const framed = (text: string): Buffer => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(Buffer.byteLength(text));
  return Buffer.concat([length, Buffer.from(text)]);
};

describe('instreamScan', () => {
  it('sends each chunk with its length and ends with an empty one', async () => {
    const clamd = await fakeClamd('stream: OK\0');

    await expect(instreamScan(options(clamd.port), body('abc', 'defg'))).resolves.toEqual({
      outcome: 'clean',
    });
    expect(clamd.received()).toEqual(
      Buffer.concat([Buffer.from('zINSTREAM\0'), framed('abc'), framed('defg'), Buffer.alloc(4)]),
    );
  });

  it('reports the signature clamd names', async () => {
    const clamd = await fakeClamd('stream: Eicar-Test-Signature FOUND\0');

    await expect(instreamScan(options(clamd.port), body('x'))).resolves.toEqual({
      outcome: 'infected',
      signature: 'Eicar-Test-Signature',
    });
  });

  it.each([
    ['a password-protected file', 'stream: Heuristics.Encrypted.Zip FOUND\0', 'encrypted'],
    [
      'a partly scanned file',
      'stream: Heuristics.Limits.Exceeded.MaxFileSize FOUND\0',
      'over_limit',
    ],
    ['a refused stream', 'INSTREAM size limit exceeded. ERROR\0', 'engine_error'],
    ['an answer it does not know', 'stream: maybe\0', 'engine_error'],
    ['no answer before the line closes', '', 'engine_error'],
  ])('gives no verdict for %s', async (_case, reply, reason) => {
    const clamd = await fakeClamd(reply);

    const result = instreamScan(options(clamd.port), body('x'));

    await expect(result).rejects.toBeInstanceOf(ScanFailedError);
    await expect(result).rejects.toMatchObject({ reason });
  });

  it('gives up on an engine that stays silent', async () => {
    const clamd = await fakeClamd(null);

    await expect(instreamScan(options(clamd.port), body('x'))).rejects.toMatchObject({
      reason: 'timeout',
    });
  });

  it('gives no verdict when nothing is listening', async () => {
    const { port } = await fakeClamd(null);
    server?.close();
    server = undefined;

    await expect(instreamScan(options(port), body('x'))).rejects.toMatchObject({
      reason: 'unreachable',
    });
  });

  it('reports a file it could not read as a read failure', async () => {
    const clamd = await fakeClamd(null);
    // eslint-disable-next-line @typescript-eslint/require-await, require-yield
    async function* broken(): AsyncGenerator<Uint8Array> {
      throw new Error('storage went away');
    }

    await expect(instreamScan(options(clamd.port), broken())).rejects.toMatchObject({
      reason: 'read_failed',
    });
  });
});
