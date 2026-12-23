/**
 * One conversation with clamd over TCP. Commands are sent in the `z` form, so an answer ends with
 * a NUL byte, and clamd closes the line after it.
 */
import { connect, type Socket } from 'node:net';
import { ScanFailedError } from './virus-scanner.js';

export interface ClamdLimits {
  readonly host: string;
  readonly port: number;
  readonly connectTimeoutMs: number;
  /** The longest clamd may take nothing in. It does not apply to waiting for the verdict. */
  readonly idleTimeoutMs: number;
}

export class ClamdConnection {
  private received = '';
  private closed = false;
  /** Set once the whole answer is in, or no more can come. */
  private readonly ended: Promise<void>;

  private constructor(
    private readonly socket: Socket,
    private readonly idleTimeoutMs: number,
    /** The time limit of the whole conversation. */
    private readonly deadline: AbortSignal,
  ) {
    socket.setEncoding('utf8');
    this.ended = new Promise((resolve) => {
      socket.on('data', (text: string) => {
        this.received += text;
        if (this.received.includes('\0')) resolve();
      });
      socket.on('close', () => {
        this.closed = true;
        resolve();
      });
    });
    // A reset is reported by `close`; without a listener it would end the process.
    socket.on('error', () => undefined);
  }

  /** Rejects with `scanner_unreachable` when no connection can be made in time. */
  static open(limits: ClamdLimits, deadline: AbortSignal): Promise<ClamdConnection> {
    return new Promise((resolve, reject) => {
      const socket = connect({ host: limits.host, port: limits.port });
      const fail = (cause: unknown): void => {
        clearTimeout(timer);
        socket.destroy();
        reject(new ScanFailedError('scanner_unreachable', { cause }));
      };
      const timer = setTimeout(() => {
        fail(new Error('Connecting to the scanner took too long.'));
      }, limits.connectTimeoutMs);
      socket.once('error', fail);
      socket.once('connect', () => {
        clearTimeout(timer);
        socket.off('error', fail);
        resolve(new ClamdConnection(socket, limits.idleTimeoutMs, deadline));
      });
    });
  }

  /** True once clamd has answered or hung up: there is no use sending more. */
  get isAnswered(): boolean {
    return this.closed || this.received.includes('\0');
  }

  /**
   * Hands the bytes to the socket and waits until it can take more. Returns early when clamd has
   * answered, so the caller reads why. Rejects with `scanner_stalled` when nothing moves.
   */
  async send(data: Uint8Array | string): Promise<void> {
    if (this.isAnswered || this.socket.write(data)) return;
    let timer: NodeJS.Timeout | undefined;
    let drained: (() => void) | undefined;
    try {
      await this.withinDeadline(
        Promise.race([
          this.ended,
          new Promise<void>((resolve) => {
            drained = resolve;
            this.socket.once('drain', resolve);
          }),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              reject(new ScanFailedError('scanner_stalled'));
            }, this.idleTimeoutMs);
          }),
        ]),
      );
    } finally {
      clearTimeout(timer);
      if (drained !== undefined) this.socket.off('drain', drained);
    }
  }

  /** The answer without its NUL. Rejects with `scanner_dropped` when the line closed without one. */
  async answer(): Promise<string> {
    await this.withinDeadline(this.ended);
    const end = this.received.indexOf('\0');
    if (end < 0) throw new ScanFailedError('scanner_dropped');
    return this.received.slice(0, end);
  }

  close(): void {
    this.socket.destroy();
  }

  private async withinDeadline(work: Promise<void>): Promise<void> {
    const late = (): ScanFailedError => new ScanFailedError('scan_timeout');
    if (this.deadline.aborted) throw late();
    let stop: (() => void) | undefined;
    try {
      await Promise.race([
        work,
        new Promise<never>((_resolve, reject) => {
          stop = () => {
            reject(late());
          };
          this.deadline.addEventListener('abort', stop, { once: true });
        }),
      ]);
    } finally {
      if (stop !== undefined) this.deadline.removeEventListener('abort', stop);
    }
  }
}
