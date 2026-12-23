/**
 * What the worker needs for its storage jobs (RULINGS §15). Its identity is not the API's: it may
 * only list and delete (`infra/storage/sweep-policy.json`), and it signs nothing.
 */
import { z } from 'zod';
import { DEV_DEFAULT_STORAGE_SECRETS } from '../platform/redaction/development-defaults.js';
import { MIN_REDACTABLE_LENGTH } from '../platform/redaction/registered-values.js';
import { SWEEP_MODES } from '../platform/jobs/define-job.js';
import type { ObjectStorageConfig } from './app-config.js';
import {
  checkObjectStorageTransport,
  objectStorageTransportEnvShape,
} from './transport-security.js';
import { UPLOAD_IDENTITY_KEYS } from './upload-identity.js';

const optionalText = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().min(1).optional(),
);

export const workerStorageEnvShape = {
  /** `dry-run` counts and deletes nothing: the default until an operator has read the counts. */
  ATTACHMENT_ORPHAN_SWEEP: z.enum(SWEEP_MODES).default('dry-run'),
  S3_ENDPOINT: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.url({ protocol: /^https?$/ }).optional(),
  ),
  ...objectStorageTransportEnvShape,
  S3_REGION: optionalText,
  S3_BUCKET: optionalText,
  S3_ACCESS_KEY_ID: optionalText,
  S3_SECRET_ACCESS_KEY: optionalText,
  S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).default('false'),
  /** The document jobs' own identity (`worker-document-storage.ts`). */
  S3_DOCUMENT_ACCESS_KEY_ID: optionalText,
  S3_DOCUMENT_SECRET_ACCESS_KEY: optionalText,
  /** Declared only to be refused: they sign client uploads. */
  S3_UPLOAD_ACCESS_KEY_ID: optionalText,
  S3_UPLOAD_SECRET_ACCESS_KEY: optionalText,
};

type WorkerStorageEnv = z.infer<z.ZodObject<typeof workerStorageEnvShape>>;

const REQUIRED = ['S3_REGION', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const;

export function checkWorkerStorage(
  env: WorkerStorageEnv,
  {
    strict,
    production,
    documentsOff,
    anchorsOn,
    scans,
  }: {
    readonly strict: boolean;
    readonly production: boolean;
    /** Whether `MODULES_DISABLED` switches the document jobs' module off. */
    readonly documentsOff: boolean;
    /** Whether the audit anchor bucket is set; it shares the endpoint and region. */
    readonly anchorsOn: boolean;
    /** Whether the worker rescans: it then removes infected files, whatever the sweep does. */
    readonly scans: boolean;
  },
  context: z.core.$RefinementCtx,
): void {
  const refuse = (variable: string, message: string): void => {
    context.addIssue({ code: 'custom', path: [variable], message });
  };
  const sweepKeys = env.S3_ACCESS_KEY_ID !== undefined || env.S3_SECRET_ACCESS_KEY !== undefined;
  const shared =
    env.S3_ENDPOINT !== undefined || env.S3_REGION !== undefined || env.S3_BUCKET !== undefined;
  const documentKeys =
    env.S3_DOCUMENT_ACCESS_KEY_ID !== undefined || env.S3_DOCUMENT_SECRET_ACCESS_KEY !== undefined;
  // The endpoint, region and bucket alone may be there for the document jobs.
  const forDocuments = documentKeys || (env.ATTACHMENT_ORPHAN_SWEEP === 'off' && !documentsOff);
  const some = sweepKeys || (shared && !forDocuments && !anchorsOn);
  if (some || (strict && (scans || env.ATTACHMENT_ORPHAN_SWEEP !== 'off'))) {
    REQUIRED.filter((key) => env[key] === undefined).forEach((key) => {
      refuse(
        key,
        scans
          ? 'is required to remove infected files and by the orphan sweep'
          : 'is required by the orphan sweep (or set ATTACHMENT_ORPHAN_SWEEP=off)',
      );
    });
  }
  if (production) {
    checkObjectStorageTransport(
      { variable: 'S3_ENDPOINT', url: env.S3_ENDPOINT, allowPlaintext: env.S3_ALLOW_PLAINTEXT },
      context,
    );
  }
  if (!strict) {
    return;
  }
  UPLOAD_IDENTITY_KEYS.filter((key) => env[key] !== undefined).forEach((key) => {
    refuse(key, 'belongs to the API alone; remove it from the worker');
  });
  const secret = env.S3_SECRET_ACCESS_KEY;
  if (secret !== undefined && DEV_DEFAULT_STORAGE_SECRETS.has(secret)) {
    refuse('S3_SECRET_ACCESS_KEY', 'must not use a local-development default secret');
  }
  if (production && secret !== undefined && secret.length < MIN_REDACTABLE_LENGTH) {
    refuse(
      'S3_SECRET_ACCESS_KEY',
      `must have at least ${String(MIN_REDACTABLE_LENGTH)} characters in the production profile`,
    );
  }
}

export function toWorkerStorage(env: WorkerStorageEnv): ObjectStorageConfig | null {
  const { S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = env;
  if (
    S3_REGION === undefined ||
    S3_BUCKET === undefined ||
    S3_ACCESS_KEY_ID === undefined ||
    S3_SECRET_ACCESS_KEY === undefined
  ) {
    return null;
  }
  const identity = { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY };
  return {
    endpoint: env.S3_ENDPOINT,
    region: S3_REGION,
    bucket: S3_BUCKET,
    ...identity,
    forcePathStyle: env.S3_FORCE_PATH_STYLE === 'true',
    // The port can sign uploads; nothing in the worker asks it to, and this identity may not write.
    upload: identity,
  };
}
