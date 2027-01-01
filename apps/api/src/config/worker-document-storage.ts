/**
 * The storage identity of the worker's document jobs (RULINGS §19). It may only read objects under
 * `t/` and write under `stored/`, where it can also overwrite
 * (`infra/storage/document-policy.json`): it lists and deletes nothing, signs nothing, and is neither the API's identity nor the sweep's.
 */
import { DEV_DEFAULT_STORAGE_SECRETS } from '../platform/redaction/development-defaults.js';
import { MIN_REDACTABLE_LENGTH } from '../platform/redaction/registered-values.js';
import type { ObjectStorageConfig } from './app-config.js';
import { ConfigValidationError } from './load-config.js';

const KEY = 'S3_DOCUMENT_ACCESS_KEY_ID';
const SECRET = 'S3_DOCUMENT_SECRET_ACCESS_KEY';

export interface DocumentStorageEnv {
  readonly S3_ENDPOINT?: string | undefined;
  readonly S3_REGION?: string | undefined;
  readonly S3_BUCKET?: string | undefined;
  readonly S3_FORCE_PATH_STYLE: 'true' | 'false';
  readonly S3_ACCESS_KEY_ID?: string | undefined;
  readonly S3_SECRET_ACCESS_KEY?: string | undefined;
  readonly S3_DOCUMENT_ACCESS_KEY_ID?: string | undefined;
  readonly S3_DOCUMENT_SECRET_ACCESS_KEY?: string | undefined;
}

interface Strictness {
  /** Outside local use. */
  readonly strict: boolean;
  readonly production: boolean;
  /** Whether the module whose files these jobs make is switched on. */
  readonly enabled: boolean;
}

interface Problem {
  readonly variable: string;
  readonly problem: string;
}

function secretProblems(env: DocumentStorageEnv, production: boolean): Problem[] {
  const secret = env.S3_DOCUMENT_SECRET_ACCESS_KEY;
  const problems: Problem[] = [];
  const differs = (variable: string, own: string | undefined, other: string | undefined) => {
    if (own !== undefined && own === other) {
      problems.push({ variable, problem: `must differ from the orphan sweep's` });
    }
  };
  differs(KEY, env.S3_DOCUMENT_ACCESS_KEY_ID, env.S3_ACCESS_KEY_ID);
  differs(SECRET, secret, env.S3_SECRET_ACCESS_KEY);
  if (secret !== undefined && DEV_DEFAULT_STORAGE_SECRETS.has(secret)) {
    problems.push({ variable: SECRET, problem: 'must not use a local-development default secret' });
  }
  if (production && secret !== undefined && secret.length < MIN_REDACTABLE_LENGTH) {
    problems.push({
      variable: SECRET,
      problem: `must have at least ${String(MIN_REDACTABLE_LENGTH)} characters in the production profile`,
    });
  }
  return problems;
}

/** `null` while the module is off, or locally with nothing set. Throws what is wrong with it. */
export function toDocumentStorage(
  env: DocumentStorageEnv,
  { strict, production, enabled }: Strictness,
): ObjectStorageConfig | null {
  const {
    S3_REGION: region,
    S3_BUCKET: bucket,
    S3_DOCUMENT_ACCESS_KEY_ID: accessKeyId,
    S3_DOCUMENT_SECRET_ACCESS_KEY: secretAccessKey,
  } = env;
  const set = accessKeyId !== undefined || secretAccessKey !== undefined;
  if (!set && !(strict && enabled)) {
    return null;
  }
  const required = {
    S3_REGION: region,
    S3_BUCKET: bucket,
    [KEY]: accessKeyId,
    [SECRET]: secretAccessKey,
  };
  const problems: Problem[] = Object.entries(required)
    .filter(([, value]) => value === undefined)
    .map(([variable]) => ({
      variable,
      problem: 'is required by the document jobs and the virus scan',
    }));
  if (strict) {
    problems.push(...secretProblems(env, production));
  }
  if (
    problems.length > 0 ||
    region === undefined ||
    bucket === undefined ||
    accessKeyId === undefined ||
    secretAccessKey === undefined
  ) {
    throw new ConfigValidationError(problems);
  }
  const identity = { accessKeyId, secretAccessKey };
  return {
    endpoint: env.S3_ENDPOINT,
    region,
    bucket,
    ...identity,
    forcePathStyle: env.S3_FORCE_PATH_STYLE === 'true',
    // The port can sign uploads; nothing in the worker asks it to.
    upload: identity,
  };
}
