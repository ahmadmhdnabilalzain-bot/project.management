import type { z } from 'zod';

/**
 * Uploads are signed by their own storage identity, which may only write pending objects. The
 * API's identity reads, copies and deletes, and never signs anything a client can write with.
 */
export const UPLOAD_IDENTITY_KEYS = [
  'S3_UPLOAD_ACCESS_KEY_ID',
  'S3_UPLOAD_SECRET_ACCESS_KEY',
] as const;

const DEV_DEFAULT_UPLOAD_SECRET = 'minio_upload_dev_password';

/** Set to `true` to run production on a provider where one identity cannot be restricted. */
export const ACCEPT_UNRESTRICTED_KEY = 'S3_ACCEPT_UNRESTRICTED_UPLOAD_IDENTITY';

/**
 * Providers whose static access keys cannot be limited to writing under one prefix. Only what is
 * listed here can be detected: elsewhere the operator must apply the shipped policies.
 */
const UNRESTRICTABLE_HOSTS = ['.r2.cloudflarestorage.com'] as const;

interface ProviderEnv {
  readonly S3_ENDPOINT?: string | undefined;
  readonly S3_ACCEPT_UNRESTRICTED_UPLOAD_IDENTITY: 'true' | 'false';
}

export function checkUploadProvider(
  env: ProviderEnv,
  production: boolean,
  context: z.core.$RefinementCtx,
): void {
  if (!production || env.S3_ENDPOINT === undefined || !URL.canParse(env.S3_ENDPOINT)) {
    return;
  }
  const { hostname } = new URL(env.S3_ENDPOINT);
  const unrestrictable = UNRESTRICTABLE_HOSTS.some((suffix) => hostname.endsWith(suffix));
  if (unrestrictable && env.S3_ACCEPT_UNRESTRICTED_UPLOAD_IDENTITY !== 'true') {
    addIssue(
      context,
      ACCEPT_UNRESTRICTED_KEY,
      'must be "true": this storage provider cannot restrict the upload identity',
    );
  }
}

interface UploadIdentityEnv {
  readonly S3_ACCESS_KEY_ID?: string | undefined;
  readonly S3_SECRET_ACCESS_KEY?: string | undefined;
  readonly S3_UPLOAD_ACCESS_KEY_ID?: string | undefined;
  readonly S3_UPLOAD_SECRET_ACCESS_KEY?: string | undefined;
}

export interface StorageIdentity {
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

function addIssue(context: z.core.$RefinementCtx, variable: string, message: string): void {
  context.addIssue({ code: 'custom', path: [variable], message });
}

/**
 * Half a pair is always wrong. Outside `local` (`strict`) both must be set, and neither value may
 * be the API's own or the development default. Messages name variables, never values.
 */
export function checkUploadIdentity(
  env: UploadIdentityEnv,
  strict: boolean,
  context: z.core.$RefinementCtx,
): void {
  const anySet = UPLOAD_IDENTITY_KEYS.some((key) => env[key] !== undefined);
  UPLOAD_IDENTITY_KEYS.filter((key) => (strict || anySet) && env[key] === undefined).forEach(
    (key) => {
      addIssue(context, key, 'is required: uploads are signed by their own storage identity');
    },
  );
  if (!strict) {
    return;
  }
  if (
    env.S3_UPLOAD_ACCESS_KEY_ID !== undefined &&
    env.S3_UPLOAD_ACCESS_KEY_ID === env.S3_ACCESS_KEY_ID
  ) {
    addIssue(context, 'S3_UPLOAD_ACCESS_KEY_ID', 'must differ from S3_ACCESS_KEY_ID');
  }
  if (
    env.S3_UPLOAD_SECRET_ACCESS_KEY !== undefined &&
    env.S3_UPLOAD_SECRET_ACCESS_KEY === env.S3_SECRET_ACCESS_KEY
  ) {
    addIssue(context, 'S3_UPLOAD_SECRET_ACCESS_KEY', 'must differ from S3_SECRET_ACCESS_KEY');
  }
  if (env.S3_UPLOAD_SECRET_ACCESS_KEY === DEV_DEFAULT_UPLOAD_SECRET) {
    addIssue(
      context,
      'S3_UPLOAD_SECRET_ACCESS_KEY',
      'must not use a local-development default secret outside the local profile',
    );
  }
}

/** The configured upload identity, or the API's own where none is allowed to be set (`local`). */
export function uploadIdentity(env: UploadIdentityEnv, api: StorageIdentity): StorageIdentity {
  const { S3_UPLOAD_ACCESS_KEY_ID: accessKeyId, S3_UPLOAD_SECRET_ACCESS_KEY: secretAccessKey } =
    env;
  return accessKeyId === undefined || secretAccessKey === undefined
    ? api
    : { accessKeyId, secretAccessKey };
}
