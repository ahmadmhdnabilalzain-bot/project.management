/**
 * A stand-in for clamd that speaks the commands the adapter uses (`zPING`, `zVERSION`,
 * `zINSTREAM`). It is not a scanner: a test says what it answers.
 */
import { createServer, type Server, type Socket } from 'node:net';

/** What to do once a whole stream has arrived: send this reply, cut the line, or say nothing. */
export type FakeReply = string | { readonly do: 'drop' | 'hang' };

export interface FakeClamdOptions {
  readonly reply?: (content: Buffer) => FakeReply;
  /** Like clamd's StreamMaxLength: more than this is refused at once and the line closed. */
  readonly streamMaxLength?: number;
  readonly version?: string;
  /** Answer this after the first piece, before the stream has ended. */
  readonly answerEarly?: string;
  /** Accept and then never read, like a clamd whose threads are all taken. */
  readonly stopReading?: boolean;
}

export interface FakeClamd {
  readonly port: number;
  /** The content of every complete stream, in order. */
  readonly streams: Buffer[];
  close(): Promise<void>;
}

const EICAR_MARK = 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE';

export const eicarAware = (content: Buffer): string =>
  content.includes(EICAR_MARK) ? 'stream: Eicar-Test-Signature FOUND' : 'stream: OK';

export async function startFakeClamd(options: FakeClamdOptions = {}): Promise<FakeClamd> {
  const streams: Buffer[] = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => undefined);
    if (options.stopReading === true) {
      socket.pause();
      return;
    }
    let pending = Buffer.alloc(0);
    let command: string | undefined;
    const chunks: Buffer[] = [];
    let received = 0;
    const answer = (text: string): void => {
      socket.end(`${text}\0`);
    };
    socket.on('data', (data: Buffer) => {
      pending = Buffer.concat([pending, data]);
      if (command === undefined) {
        const end = pending.indexOf(0);
        if (end < 0) return;
        command = pending.subarray(0, end).toString();
        pending = pending.subarray(end + 1);
        if (command === 'zPING') answer('PONG');
        if (command === 'zVERSION') answer(options.version ?? 'ClamAV 1.4.3');
      }
      if (command !== 'zINSTREAM') return;
      while (pending.length >= 4) {
        const length = pending.readUInt32BE(0);
        if (length === 0) {
          const content = Buffer.concat(chunks);
          streams.push(content);
          pending = Buffer.alloc(0);
          const reply = (options.reply ?? eicarAware)(content);
          if (typeof reply === 'string') answer(reply);
          else if (reply.do === 'drop') socket.destroy();
          return;
        }
        if (received + length > (options.streamMaxLength ?? Number.MAX_SAFE_INTEGER)) {
          command = 'refused';
          answer('INSTREAM size limit exceeded. ERROR');
          return;
        }
        if (pending.length < 4 + length) return;
        if (options.answerEarly !== undefined) {
          command = 'answered';
          answer(options.answerEarly);
          return;
        }
        chunks.push(pending.subarray(4, 4 + length));
        received += length;
        pending = pending.subarray(4 + length);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('The fake clamd has no port.');
  }
  return {
    port: address.port,
    streams,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
}
