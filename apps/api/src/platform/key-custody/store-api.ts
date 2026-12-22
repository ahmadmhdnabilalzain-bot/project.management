import { createWriteStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { request } from 'node:https';
import { pipeline } from 'node:stream/promises';

export type StoreState = 'unsealed' | 'sealed' | 'unreachable';

/** The three things the guard asks of the store. */
export interface GuardedStore {
  state(): Promise<StoreState>;
  /** Writes a snapshot to `file`, calling `onProgress` as it arrives. */
  snapshot(file: string, onProgress: () => void): Promise<void>;
}

/** No answer, or no byte, for this long ends a request. */
const IDLE_TIMEOUT_MS = 30_000;
/** The whole of one request, a snapshot download included: far above a slow disk, below a day. */
const TOTAL_TIMEOUT_MS = 30 * 60_000;
const OK = 200;

export interface StoreTimeouts {
  readonly idleMs: number;
  readonly totalMs: number;
}

export class HttpGuardedStore implements GuardedStore {
  constructor(
    private readonly settings: {
      readonly url: string;
      readonly ca: string;
      readonly tokenFile: string;
    },
    private readonly timeouts: StoreTimeouts = {
      idleMs: IDLE_TIMEOUT_MS,
      totalMs: TOTAL_TIMEOUT_MS,
    },
  ) {}

  /** Needs no token: a lost or expired token must not hide a sealed store. */
  async state(): Promise<StoreState> {
    try {
      const response = await this.send('GET', '/v1/sys/seal-status', null);
      const chunks: Buffer[] = [];
      for await (const chunk of response) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { sealed?: unknown };
      if (response.statusCode !== OK || typeof body.sealed !== 'boolean') return 'unreachable';
      return body.sealed ? 'sealed' : 'unsealed';
    } catch {
      // Refused, timed out, bad certificate or not the store's API: all mean "cannot be used".
      return 'unreachable';
    }
  }

  async snapshot(file: string, onProgress: () => void): Promise<void> {
    const token = (await readFile(this.settings.tokenFile, 'utf8')).trim();
    // The token is periodic: each renewal restarts its period.
    (await this.expectOk('POST', '/v1/auth/token/renew-self', token)).resume();
    const response = await this.expectOk('GET', '/v1/sys/storage/raft/snapshot', token);
    await pipeline(
      response,
      async function* report(chunks: AsyncIterable<Buffer>) {
        for await (const chunk of chunks) {
          onProgress();
          yield chunk;
        }
      },
      createWriteStream(file, { flags: 'wx', mode: 0o600 }),
    );
  }

  private async expectOk(method: string, path: string, token: string): Promise<IncomingMessage> {
    const response = await this.send(method, path, token);
    if (response.statusCode !== OK) {
      response.resume();
      const status = String(response.statusCode);
      throw Object.assign(new Error(`The key store answered ${path} with ${status}.`), {
        code: `KEY_STORE_HTTP_${status}`,
      });
    }
    return response;
  }

  private send(method: string, path: string, token: string | null): Promise<IncomingMessage> {
    return new Promise((resolve, reject) => {
      const sent = request(
        new URL(path, this.settings.url),
        {
          method,
          ca: this.settings.ca,
          rejectUnauthorized: true,
          signal: AbortSignal.timeout(this.timeouts.totalMs),
          headers: token === null ? {} : { 'x-vault-token': token },
        },
        resolve,
      );
      // Restarts with every byte, so a large snapshot that keeps coming is not cut off.
      sent.setTimeout(this.timeouts.idleMs, () => {
        sent.destroy(
          Object.assign(new Error('The key store stopped answering.'), {
            code: 'KEY_STORE_TIMEOUT',
          }),
        );
      });
      sent.on('error', reject);
      sent.end();
    });
  }
}
