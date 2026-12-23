/**
 * The audit verification (threat model D-09): the login that reads the chain, `pm_auditor`, and the
 * write-once bucket its head is anchored in. The bucket is the operator's to give: without it the
 * chain is still verified, and the worker says that nothing is anchored.
 */
import { z } from 'zod';
import { DEV_DEFAULT_STORAGE_SECRETS } from '../platform/redaction/development-defaults.js';
import { MIN_REDACTABLE_LENGTH } from '../platform/redaction/registered-values.js';
import type { ObjectStorageConfig } from './app-config.js';
import { blankToUndefined } from './env-values.js';

const BUCKET = 'AUDIT_ANCHOR_S3_BUCKET';
const KEY = 'AUDIT_ANCHOR_S3_ACCESS_KEY_ID';
const SECRET = 'AUDIT_ANCHOR_S3_SECRET_ACCESS_KEY';

const optionalText = z.preprocess(blankToUndefined, z.string().trim().min(1).optional());

export const auditEnvShape = {
  AUDIT_VERIFY_DATABASE_URL: z.preprocess(
    blankToUndefined,
    z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  ),
  AUDIT_ANCHOR_S3_BUCKET: optionalText,
  AUDIT_ANCHOR_S3_ACCESS_KEY_ID: optionalText,
  AUDIT_ANCHOR_S3_SECRET_ACCESS_KEY: optionalText,
};

/** The store's address is the one of the other storage identities. */
type AnchorStorageEnv = z.infer<z.ZodObject<typeof auditEnvShape>> & {
  readonly S3_ENDPOINT?: string | undefined;
  readonly S3_REGION?: string | undefined;
  readonly S3_FORCE_PATH_STYLE: 'true' | 'false';
  readonly S3_BUCKET?: string | undefined;
  readonly S3_ACCESS_KEY_ID?: string | undefined;
  readonly S3_DOCUMENT_ACCESS_KEY_ID?: string | undefined;
};

export const anchorsConfigured = (env: z.infer<z.ZodObject<typeof auditEnvShape>>): boolean =>
  [env[BUCKET], env[KEY], env[SECRET]].some((value) => value !== undefined);

export function checkAudit(
  env: AnchorStorageEnv,
  { strict, production }: { readonly strict: boolean; readonly production: boolean },
  context: z.core.$RefinementCtx,
): void {
  const refuse = (variable: string, message: string): void => {
    context.addIssue({ code: 'custom', path: [variable], message });
  };
  if (strict && env.AUDIT_VERIFY_DATABASE_URL === undefined) {
    refuse('AUDIT_VERIFY_DATABASE_URL', 'is required by the daily verification of the audit log');
  }
  if (!anchorsConfigured(env)) {
    return;
  }
  for (const variable of [BUCKET, KEY, SECRET, 'S3_REGION'] as const) {
    if (env[variable] === undefined) {
      refuse(variable, 'is required by the audit anchor bucket');
    }
  }
  if (!strict) {
    return;
  }
  if (env[BUCKET] !== undefined && env[BUCKET] === env.S3_BUCKET) {
    refuse(BUCKET, 'must not be the bucket of the files');
  }
  const others = [env.S3_ACCESS_KEY_ID, env.S3_DOCUMENT_ACCESS_KEY_ID];
  if (env[KEY] !== undefined && others.includes(env[KEY])) {
    refuse(KEY, 'must be an identity of its own');
  }
  const secret = env[SECRET];
  if (secret !== undefined && DEV_DEFAULT_STORAGE_SECRETS.has(secret)) {
    refuse(SECRET, 'must not use a local-development default secret');
  }
  if (production && secret !== undefined && secret.length < MIN_REDACTABLE_LENGTH) {
    refuse(
      SECRET,
      `must have at least ${String(MIN_REDACTABLE_LENGTH)} characters in the production profile`,
    );
  }
}

export function toAnchorStorage(env: AnchorStorageEnv): ObjectStorageConfig | null {
  const {
    S3_REGION: region,
    AUDIT_ANCHOR_S3_BUCKET: bucket,
    AUDIT_ANCHOR_S3_ACCESS_KEY_ID: accessKeyId,
    AUDIT_ANCHOR_S3_SECRET_ACCESS_KEY: secretAccessKey,
  } = env;
  if (
    region === undefined ||
    bucket === undefined ||
    accessKeyId === undefined ||
    secretAccessKey === undefined
  ) {
    return null;
  }
  const identity = { accessKeyId, secretAccessKey };
  return {
    endpoint: env.S3_ENDPOINT,
    region,
    bucket,
    ...identity,
    forcePathStyle: env.S3_FORCE_PATH_STYLE === 'true',
    // Nothing signs an upload into this bucket.
    upload: identity,
  };
}
