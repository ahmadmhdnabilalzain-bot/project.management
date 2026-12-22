import { readFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { z } from 'zod';
import { CRYPTO_ERROR_REASONS, CryptoError, type CryptoErrorReason } from '../crypto.errors.js';

/**
 * The Vault Transit HTTP API, as served by OpenBao (ADR-0012 Amendment 1). One client holds one
 * token and one master key, so sessions and person data each have their own client, key and
 * access policy. The master key must be a **derived** key: its context then selects the key
 * actually used, so a wrapped key opens only for its owner, and `rewrap` keeps that binding.
 * The store ignores the context of a key that is not derived, so such a key is refused.
 *
 * Fails closed: every failure is a {@link CryptoError} naming the operation and the store's status,
 * never a token, a plaintext, a ciphertext or the store's own message. Nothing is cached: the token
 * file is read for each request, so a replaced token applies at once.
 */
export interface TransitClientSettings {
  /** Origin of the key store, `https://` outside the local profile. */
  readonly url: string;
  /** Mount path of the transit engine. */
  readonly mount: string;
  /** This client's master key. */
  readonly keyName: string;
  /** File holding this client's token. A secret: its content is never logged. */
  readonly tokenFile: string;
  /** PEM of the certificate authority that signed the store's certificate. Null: the system's. */
  readonly ca: string | null;
  readonly timeoutMs: number;
}

/** A signing key that provisioning creates, so that readiness has something to read. */
export const SIGNING_PROBE_KEY = 'pm-sign-readiness';
const ATTEMPTS = 2;
const RETRY_PAUSE_MS = 100;
const MAX_RESPONSE_BYTES = 64 * 1024;
const HTTP_OK_END = 300;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_SERVER_ERROR = 500;
const HTTP_UNAVAILABLE = 503;

const encryptResponse = z.object({ data: z.object({ ciphertext: z.string().min(1) }) });
const decryptResponse = z.object({ data: z.object({ plaintext: z.string() }) });
const signResponse = z.object({ data: z.object({ signature: z.string().min(1) }) });
const keyResponse = z.object({
  data: z.object({
    derived: z.boolean(),
    latest_version: z.number().int().positive(),
    keys: z.record(z.string(), z.unknown()),
  }),
});
const sealStatus = z.object({ cluster_id: z.string().min(1) });
const errorResponse = z.object({ errors: z.array(z.string()) });

interface Reply {
  readonly status: number;
  readonly body: string;
}

const base64 = (value: string | Uint8Array): string => Buffer.from(value).toString('base64');

/** The `vN` of a transit ciphertext (`vault:vN:...`). */
export function ciphertextVersion(ciphertext: string): number {
  const match = /^vault:v(\d{1,9}):/.exec(ciphertext);
  if (match === null) {
    throw new CryptoError(CRYPTO_ERROR_REASONS.unwrapFailed, 'The wrapped key is malformed.');
  }
  return Number(match[1]);
}

export class TransitClient {
  /** Whether the last check saw a derived master key. Use paths check again while it is false. */
  private derived = false;

  constructor(private readonly settings: TransitClientSettings) {}

  /** Reads the token file, so a missing or empty one stops the process at start-up. */
  async token(): Promise<string> {
    let token: string;
    try {
      token = (await readFile(this.settings.tokenFile, 'utf8')).trim();
    } catch (error) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.keyStoreDenied,
        `The key store token file cannot be read: ${this.settings.tokenFile}`,
        { cause: error },
      );
    }
    if (token === '' || /\s/.test(token)) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.keyStoreDenied,
        `The key store token file does not hold one token: ${this.settings.tokenFile}`,
      );
    }
    return token;
  }

  /**
   * Encrypts under the key derived for `context`, so the result decrypts only with the same
   * context. (Transit's `associated_data` is not used: `rewrap` cannot keep it.)
   */
  async encrypt(plaintext: Uint8Array, context: string): Promise<string> {
    const reply = await this.withMasterKey('encrypt', {
      plaintext: base64(plaintext),
      context: base64(context),
    });
    return this.parse('encrypt', encryptResponse, reply).data.ciphertext;
  }

  async decrypt(ciphertext: string, context: string): Promise<Buffer> {
    const reply = await this.withMasterKey('decrypt', { ciphertext, context: base64(context) });
    return Buffer.from(this.parse('decrypt', decryptResponse, reply).data.plaintext, 'base64');
  }

  /** The same plaintext under the key's latest version. The plaintext never leaves the store. */
  async rewrap(ciphertext: string, context: string): Promise<string> {
    const reply = await this.withMasterKey('rewrap', { ciphertext, context: base64(context) });
    return this.parse('rewrap', encryptResponse, reply).data.ciphertext;
  }

  /**
   * Throws unless the store is reachable and unsealed, accepts the token and holds a derived
   * master key. Returns the key's latest version.
   */
  async checkMasterKey(): Promise<number> {
    const { derived, latest_version: latest } = await this.readKey(this.settings.keyName);
    this.derived = derived;
    if (!derived) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.keyStoreBadResponse,
        `The master key ${this.settings.keyName} was not created as a derived key; it is refused.`,
      );
    }
    return latest;
  }

  /** The store's own id, as `bao status` shows it. Empty while sealed, which is refused. */
  async clusterId(): Promise<string> {
    const reply = await this.send('read cluster id', 'GET', '/v1/sys/seal-status');
    return this.parse('read cluster id', sealStatus, reply).cluster_id;
  }

  /**
   * Throws unless this token can use the signing mount: a missing mount or an older access policy
   * would otherwise show only at the first signature.
   */
  async checkSigningMount(): Promise<void> {
    await this.signingKey(SIGNING_PROBE_KEY);
  }

  /** Creates an Ed25519 signing key; a key that exists is left as it is. */
  async createSigningKey(key: string): Promise<void> {
    await this.signingKey(key);
  }

  async sign(key: string, message: Uint8Array): Promise<Buffer> {
    const body = { input: base64(message) };
    const reply = await this.post('sign', `sign/${key}`, body, this.signingMount);
    const { signature } = this.parse('sign', signResponse, reply).data;
    return Buffer.from(signature.slice(signature.lastIndexOf(':') + 1), 'base64');
  }

  /** The public half of a signing key's latest version, base64. Creates the key if need be. */
  async publicKey(key: string): Promise<string> {
    const data = await this.signingKey(key);
    const latest = z
      .object({ public_key: z.string() })
      .safeParse(data.keys[String(data.latest_version)]);
    if (!latest.success) {
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.keyStoreBadResponse,
        'The key has no public half.',
      );
    }
    return latest.data.public_key;
  }

  /** Extends the token's life. Tokens are periodic, so each renewal restarts the period. */
  async renewToken(): Promise<void> {
    await this.send('renew token', 'POST', '/v1/auth/token/renew-self', {});
  }

  /**
   * Signing keys are created at run time, so they have a mount of their own: the access policy can
   * then grant any key name there without reaching a master key or a key's sub-paths.
   */
  private get signingMount(): string {
    return `${this.settings.mount}-signing`;
  }

  private async readKey(key: string): Promise<z.output<typeof keyResponse>['data']> {
    const reply = await this.send('read key', 'GET', `/v1/${this.settings.mount}/keys/${key}`);
    return this.parse('read key', keyResponse, reply).data;
  }

  /**
   * Writing a signing key creates it or leaves it as it is, and answers with the key either way.
   * So the access policy needs no read of this mount, and can demand the key type on every write.
   */
  private async signingKey(key: string): Promise<z.output<typeof keyResponse>['data']> {
    const body = { type: 'ed25519' };
    const reply = await this.post('create key', `keys/${key}`, body, this.signingMount);
    return this.parse('create key', keyResponse, reply).data;
  }

  private async withMasterKey(operation: string, body: object): Promise<Reply> {
    if (!this.derived) {
      await this.checkMasterKey();
    }
    return this.post(operation, `${operation}/${this.settings.keyName}`, body);
  }

  private post(
    operation: string,
    path: string,
    body: object,
    mount = this.settings.mount,
  ): Promise<Reply> {
    return this.send(operation, 'POST', `/v1/${mount}/${path}`, body);
  }

  private parse<Schema extends z.ZodType>(
    operation: string,
    schema: Schema,
    reply: Reply,
  ): z.output<Schema> {
    try {
      return schema.parse(JSON.parse(reply.body));
    } catch {
      // Neither the body nor the parser's message is kept: a good body holds key material.
      throw new CryptoError(
        CRYPTO_ERROR_REASONS.keyStoreBadResponse,
        `The key store answered ${operation} with something else than expected.`,
      );
    }
  }

  private async send(
    operation: string,
    method: 'GET' | 'POST',
    path: string,
    body?: object,
  ): Promise<Reply> {
    const token = await this.token();
    for (let attempt = 1; ; attempt += 1) {
      let failure: CryptoError;
      try {
        const reply = await this.exchange(method, path, token, body);
        if (reply.status < HTTP_OK_END) {
          return reply;
        }
        failure = refusal(operation, reply);
        // A sealed store stays sealed, and a refusal stays a refusal: only other 5xx are retried.
        if (
          reply.status < HTTP_SERVER_ERROR ||
          failure.reason === CRYPTO_ERROR_REASONS.keyStoreSealed
        ) {
          throw failure;
        }
      } catch (error) {
        if (error instanceof CryptoError) {
          throw error;
        }
        failure = transportFailure(operation, error);
      }
      if (attempt >= ATTEMPTS) {
        throw failure;
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_PAUSE_MS));
    }
  }

  private exchange(
    method: string,
    path: string,
    token: string,
    body: object | undefined,
  ): Promise<Reply> {
    const url = new URL(path, this.settings.url);
    const payload = body === undefined ? null : JSON.stringify(body);
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    return new Promise((resolve, reject) => {
      const request = send(
        url,
        {
          method,
          // A whole-exchange deadline, not an idle timeout.
          signal: AbortSignal.timeout(this.settings.timeoutMs),
          // Explicit, so that NODE_TLS_REJECT_UNAUTHORIZED cannot turn certificate checks off.
          rejectUnauthorized: true,
          headers: {
            'x-vault-token': token,
            ...(payload === null
              ? {}
              : {
                  'content-type': 'application/json',
                  'content-length': Buffer.byteLength(payload),
                }),
          },
          ...(this.settings.ca === null ? {} : { ca: this.settings.ca }),
        },
        (response) => {
          const chunks: Buffer[] = [];
          let size = 0;
          response.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_RESPONSE_BYTES) {
              request.destroy(new Error('response too large'));
              return;
            }
            chunks.push(chunk);
          });
          response.on('error', reject);
          response.on('end', () => {
            resolve({
              status: response.statusCode ?? 0,
              body: Buffer.concat(chunks).toString('utf8'),
            });
          });
        },
      );
      request.on('error', reject);
      request.end(payload ?? undefined);
    });
  }
}

/** The store's messages are matched, never copied: they can quote what was sent. */
function refusal(operation: string, reply: Reply): CryptoError {
  let messages = '';
  try {
    messages = errorResponse.parse(JSON.parse(reply.body)).errors.join(' ');
  } catch {
    // A proxy's error page, for example: the status is all there is.
  }
  const reason = refusalReason(reply.status, messages);
  return new CryptoError(
    reason,
    `The key store refused ${operation} (${reason}, status ${String(reply.status)}).`,
  );
}

function refusalReason(status: number, messages: string): CryptoErrorReason {
  if (status === HTTP_UNAVAILABLE && messages.includes('sealed')) {
    return CRYPTO_ERROR_REASONS.keyStoreSealed;
  }
  if (status === HTTP_FORBIDDEN) {
    return CRYPTO_ERROR_REASONS.keyStoreDenied;
  }
  if (messages.includes('message authentication failed')) {
    return CRYPTO_ERROR_REASONS.unwrapFailed;
  }
  if (status === HTTP_NOT_FOUND || messages.includes('key not found')) {
    return CRYPTO_ERROR_REASONS.unknownWrappingKey;
  }
  if (status === HTTP_BAD_REQUEST) {
    return CRYPTO_ERROR_REASONS.unwrapFailed;
  }
  return CRYPTO_ERROR_REASONS.keyStoreUnreachable;
}

function transportFailure(operation: string, error: unknown): CryptoError {
  const timedOut = error instanceof Error && error.name === 'AbortError';
  const reason = timedOut
    ? CRYPTO_ERROR_REASONS.keyStoreTimeout
    : CRYPTO_ERROR_REASONS.keyStoreUnreachable;
  // A Node network or TLS error names the host and the certificate problem, never the request.
  return new CryptoError(reason, `The key store did not answer ${operation} (${reason}).`, {
    cause: error,
  });
}
