/**
 * Verified TLS to PostgreSQL, Valkey and object storage in the production profile (spec 01: TLS
 * 1.2 or later in transit). Each server has one opt-out, for one inside the same private cluster, where the
 * platform's network carries the traffic. Messages name the setting and the rule, never the URL:
 * it holds a password.
 */
import { z } from 'zod';
import { blankToUndefined } from './env-values.js';

const flag = z.preprocess(blankToUndefined, z.enum(['true', 'false']).optional());

export const databaseTransportEnvShape = { DATABASE_ALLOW_PLAINTEXT: flag };
export const valkeyTransportEnvShape = { VALKEY_ALLOW_PLAINTEXT: flag };
export const sessionValkeyTransportEnvShape = { SESSION_VALKEY_ALLOW_PLAINTEXT: flag };
export const objectStorageTransportEnvShape = { S3_ALLOW_PLAINTEXT: flag };
/** Declared only to be refused: Node's switch that turns certificate checking off everywhere. */
export const certificateCheckEnvShape = { NODE_TLS_REJECT_UNAUTHORIZED: z.string().optional() };

export type TransportOptOut =
  | 'DATABASE_ALLOW_PLAINTEXT'
  | 'VALKEY_ALLOW_PLAINTEXT'
  | 'SESSION_VALKEY_ALLOW_PLAINTEXT'
  | 'S3_ALLOW_PLAINTEXT';

interface Server {
  readonly variable: string;
  readonly url: string | undefined;
  /** The opt-out's value as configured. */
  readonly allowPlaintext: string | undefined;
}

/**
 * node-postgres takes the last of a repeated parameter and verifies the certificate and the host
 * name for `verify-full`. Its other modes mean less, or will in its next major version.
 */
function isVerifiedPostgresUrl(url: string): boolean {
  const modes = new URL(url).searchParams.getAll('sslmode');
  return modes.length === 1 && modes[0] === 'verify-full';
}

/**
 * ioredis turns TLS on for a URL that starts with `rediss://`, in lower case only, and lets a
 * `tls` query parameter overwrite that.
 */
function isVerifiedValkeyUrl(url: string): boolean {
  return url.startsWith('rediss://') && !new URL(url).searchParams.has('tls');
}

function check(
  server: Server,
  isVerified: (url: string) => boolean,
  optOut: TransportOptOut,
  requirement: string,
  context: z.core.$RefinementCtx,
): void {
  const { variable, url, allowPlaintext } = server;
  // An unreadable URL already failed its own field check.
  if (allowPlaintext === 'true' || url === undefined || !URL.canParse(url) || isVerified(url)) {
    return;
  }
  context.addIssue({
    code: 'custom',
    path: [variable],
    message: `must use verified TLS in the production profile: ${requirement}. Only for a server inside the same private cluster, set ${optOut}=true instead`,
  });
}

export function checkDatabaseTransport(server: Server, context: z.core.$RefinementCtx): void {
  check(
    server,
    isVerifiedPostgresUrl,
    'DATABASE_ALLOW_PLAINTEXT',
    'add sslmode=verify-full to the URL',
    context,
  );
}

export function checkValkeyTransport(
  server: Server,
  optOut: 'VALKEY_ALLOW_PLAINTEXT' | 'SESSION_VALKEY_ALLOW_PLAINTEXT',
  context: z.core.$RefinementCtx,
): void {
  check(
    server,
    isVerifiedValkeyUrl,
    optOut,
    'the URL must start with rediss:// and have no tls parameter',
    context,
  );
}

/** Without an endpoint the storage is AWS S3, which the SDK reaches over TLS. */
export function checkObjectStorageTransport(server: Server, context: z.core.$RefinementCtx): void {
  check(
    server,
    (url) => new URL(url).protocol === 'https:',
    'S3_ALLOW_PLAINTEXT',
    'the URL must start with https://',
    context,
  );
}

export function checkCertificateVerification(
  env: { readonly NODE_TLS_REJECT_UNAUTHORIZED?: string | undefined },
  context: z.core.$RefinementCtx,
): void {
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    context.addIssue({
      code: 'custom',
      path: ['NODE_TLS_REJECT_UNAUTHORIZED'],
      message:
        'must not be 0 in the production profile: it turns certificate checking off for every connection',
    });
  }
}
