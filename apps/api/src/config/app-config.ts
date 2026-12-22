import { z } from 'zod';
import {
  type AttendanceConfig,
  attendanceEnvShape,
  toAttendanceConfig,
} from './attendance-config.js';
import { checkCryptoEnv, cryptoEnvShape, toCryptoConfig } from './crypto-config.js';
import { checkTelemetryEnv, telemetryEnvShape, toTelemetryConfig } from './telemetry-config.js';
import {
  checkUploadIdentity,
  checkUploadProvider,
  type StorageIdentity,
  uploadIdentity,
} from './upload-identity.js';

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/**
 * Every environment variable the API reads. This schema is the single source
 * of truth: docs/development.md documents the same table.
 */
/**
 * Integer environment variable. An empty value is invalid rather than silently
 * becoming 0, so a blank template entry fails at startup instead of changing behaviour.
 */
export const integerVariable = (min: number, max: number) =>
  z.preprocess(
    (value) => (value === '' ? Number.NaN : value),
    z.coerce.number().int().min(min).max(max),
  );

/**
 * Comma-separated list. Entries are trimmed and lower-cased; blanks are dropped so a
 * trailing comma is harmless, but an empty list is rejected (it would block every upload).
 */
const commaSeparatedList = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry !== ''),
  )
  .pipe(z.array(z.string()).min(1));

/** Content types accepted for attachments unless `ATTACHMENT_ALLOWED_CONTENT_TYPES` overrides them. */
const DEFAULT_ATTACHMENT_CONTENT_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'text/plain',
  'text/csv',
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
].join(',');

/** Where this deployment runs. Gates demo-only behaviour; never a security boundary on its own. */
export const DEPLOYMENT_PROFILES = ['local', 'demo', 'production'] as const;
export type DeploymentProfile = (typeof DEPLOYMENT_PROFILES)[number];

/** An optional variable: unset and blank both mean "not configured", anything else is validated. */
export const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;
const optionalText = z.preprocess(blankToUndefined, z.string().min(1).optional());

const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: integerVariable(1, 65535).default(3000),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  /**
   * Whether security-event log lines carry the client IP (ADR-0018 O6, T11: it is personal data).
   * Unset means true in `production` and false in `local` and `demo` (see `toAppConfig`).
   */
  SECURITY_LOG_CLIENT_IP: z.preprocess(blankToUndefined, z.enum(['true', 'false']).optional()),
  ...telemetryEnvShape,
  ...cryptoEnvShape,
  APP_VERSION: z.string().min(1).default('0.0.0-dev'),
  /**
   * Defaults to `local` under NODE_ENV=test and to `production` otherwise (see `effectiveProfile`):
   * a deployment that forgets to set it gets the strict rules, never the dev shortcuts.
   */
  DEPLOYMENT_PROFILE: z.enum(DEPLOYMENT_PROFILES).optional(),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  /**
   * Schema-owner URL for the migration step only. Declared so production can REFUSE it:
   * the start command unsets it, and a value here means the running API could read
   * the schema owner's login.
   */
  DATABASE_MIGRATION_URL: optionalText,
  DATABASE_POOL_MAX: integerVariable(1, 100).default(10),
  DATABASE_CONNECT_TIMEOUT_MS: integerVariable(100, 60_000).default(5_000),
  DATABASE_STATEMENT_TIMEOUT_MS: integerVariable(100, 300_000).default(10_000),
  TRUST_PROXY_HOPS: integerVariable(0, 5).default(0),
  READINESS_TIMEOUT_MS: integerVariable(100, 30_000).default(2_000),
  // Generic S3 API settings (AWS S3, Cloudflare R2, MinIO). Configuration only:
  // the attachments pipeline (ADR-0007) that uses them is a separate task.
  S3_ENDPOINT: z.preprocess(blankToUndefined, z.url({ protocol: /^https?$/ }).optional()),
  S3_REGION: optionalText,
  S3_BUCKET: optionalText,
  S3_ACCESS_KEY_ID: optionalText,
  S3_SECRET_ACCESS_KEY: optionalText,
  S3_UPLOAD_ACCESS_KEY_ID: optionalText,
  S3_UPLOAD_SECRET_ACCESS_KEY: optionalText,
  S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).default('false'),
  S3_ACCEPT_UNRESTRICTED_UPLOAD_IDENTITY: z.enum(['true', 'false']).default('false'),
  ATTACHMENT_MAX_SIZE_BYTES: integerVariable(1, 5_368_709_120).default(104_857_600),
  ATTACHMENT_ALLOWED_CONTENT_TYPES: commaSeparatedList.default(() => [
    ...DEFAULT_ATTACHMENT_CONTENT_TYPES.split(','),
  ]),
  /** Lifetime of presigned upload and download URLs. Threat model T-18: 5 minutes at most. */
  ATTACHMENT_URL_TTL_SECONDS: integerVariable(10, 300).default(300),
  /** Large files hashed at once in one process; each holds memory and a storage connection. */
  ATTACHMENT_MAX_CONCURRENT_COMPLETIONS: integerVariable(1, 64).default(4),
  ...attendanceEnvShape,
  /** An upload that was never confirmed after this long is abandoned and swept (ADR-0007 slice 2). */
  ATTACHMENT_PENDING_MAX_AGE_SECONDS: integerVariable(600, 2_592_000).default(86_400),
  /** Connection of the sweeper's own database role (`pm_attachment_sweeper`), separate from the API's. */
  ATTACHMENT_SWEEPER_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  ATTACHMENT_SWEEPER_BATCH_SIZE: integerVariable(1, 1_000).default(100),
  /** Scan runs per attachment before it stays `scan_failed` for a person to look at. */
  ATTACHMENT_SCAN_MAX_ATTEMPTS: integerVariable(1, 10).default(3),
  /**
   * Which malware scanner the API binds. `local-signature` recognises only the EICAR test string and
   * calls everything else clean: it is not an antivirus, so it is never the default outside the
   * `local` profile and production refuses it. `none` binds a scanner that fails every scan, so no
   * upload is ever served. Unset means `local-signature` in the `local` profile, `none` elsewhere.
   */
  ATTACHMENT_SCANNER: z.enum(['local-signature', 'none']).optional(),
  /** Largest object the built-in local scanner reads into memory. */
  ATTACHMENT_SCAN_MAX_BYTES: integerVariable(1, 104_857_600).default(20_971_520),
  // Event transport (ADR-0013). Only the relay and worker processes need these; the API does not.
  VALKEY_URL: z.url({ protocol: /^rediss?$/ }).optional(),
  /** Connection of the relay's own database role (`pm_relay`), separate from the API's (T-35). */
  EVENTS_RELAY_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  EVENTS_RELAY_BATCH_SIZE: integerVariable(1, 1_000).default(200),
  EVENTS_RELAY_LEASE_SECONDS: integerVariable(10, 300).default(30),
  EVENTS_RELAY_POLL_INTERVAL_MS: integerVariable(50, 10_000).default(500),
  EVENTS_RELAY_PUBLISH_TIMEOUT_MS: integerVariable(500, 60_000).default(5_000),
  /** Claims after which an unpublished row is quarantined as poison. */
  EVENTS_RELAY_MAX_CLAIMS: integerVariable(2, 100).default(10),
  /** Consecutive refunded transport failures on one row after which a failure counts as a claim. */
  EVENTS_RELAY_MAX_REFUNDED_FAILURES: integerVariable(1, 1_000).default(20),
  /** The relay stops publishing while any consumer queue has more waiting jobs than this. */
  EVENTS_QUEUE_WAITING_LIMIT: integerVariable(100, 1_000_000).default(5_000),
  EVENTS_VALKEY_POLICY_CHECK_INTERVAL_MS: integerVariable(1_000, 3_600_000).default(300_000),
});

const S3_REQUIRED_KEYS = [
  'S3_REGION',
  'S3_BUCKET',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
] as const;

/** Credentials shipped in infra/docker for local development; they must never reach production. */
export const DEV_DEFAULT_PASSWORDS = new Set([
  'pm_app_dev',
  'pm_migrator_dev',
  'pm_relay_dev',
  'pm_attachment_sweeper_dev',
  'postgres_dev',
]);
const DEV_DEFAULT_STORAGE_SECRETS = new Set(['minio_dev_password', 'minio_api_dev_password']);
const MIGRATION_OWNER_ROLE = 'pm_migrator';
const EVENT_RELAY_ROLE = 'pm_relay';

/**
 * Production guard, in force outside the `local` profile whatever `NODE_ENV` is: the runtime
 * must connect as the restricted application role with a real password. Messages name the rule, never the value, so a bad
 * URL cannot leak into logs. Hosts such as localhost stay allowed (sidecar DB proxies).
 */
export const envSchema = baseEnvSchema.superRefine((env, context) => {
  // Object storage is all-or-nothing, and fail closed: every profile except `local` (and always
  // NODE_ENV=production) needs it, so a missing or half-configured bucket fails at startup, not at
  // first upload.
  const anyS3 =
    env.S3_ENDPOINT !== undefined || S3_REQUIRED_KEYS.some((key) => env[key] !== undefined);
  const storageRequired = env.NODE_ENV === 'production' || effectiveProfile(env) !== 'local';
  if (anyS3 || storageRequired) {
    for (const key of S3_REQUIRED_KEYS) {
      if (env[key] === undefined) {
        context.addIssue({
          code: 'custom',
          path: [key],
          message:
            'is required: set the S3_* variables together, and always outside the local profile',
        });
      }
    }
  }
  checkTelemetryEnv(env, effectiveProfile(env), context);
  checkUploadIdentity(env, storageRequired, context);
  checkUploadProvider(env, effectiveProfile(env) === 'production', context);
  checkCryptoEnv(env, effectiveProfile(env), context);
  checkRelayLease(env, context);
  if (env.NODE_ENV !== 'production' && effectiveProfile(env) === 'local') {
    return;
  }
  checkProductionProfile(env, context);
  if (
    env.S3_SECRET_ACCESS_KEY !== undefined &&
    DEV_DEFAULT_STORAGE_SECRETS.has(env.S3_SECRET_ACCESS_KEY)
  ) {
    context.addIssue({
      code: 'custom',
      path: ['S3_SECRET_ACCESS_KEY'],
      message: 'must not use a local-development default secret outside the local profile',
    });
  }
  // By profile, not NODE_ENV: the demo runs a production build and may opt in (synthetic data).
  if (effectiveProfile(env) === 'production' && env.ATTACHMENT_SCANNER === 'local-signature') {
    context.addIssue({
      code: 'custom',
      path: ['ATTACHMENT_SCANNER'],
      message:
        'must not be "local-signature" in production: it only recognises a test string and is not an antivirus',
    });
  }
  if (env.DATABASE_MIGRATION_URL !== undefined) {
    context.addIssue({
      code: 'custom',
      path: ['DATABASE_MIGRATION_URL'],
      message:
        'must be unset when the API runs outside the local profile (it is for the pre-deploy migration only)',
    });
  }
  const connections: [string, string | undefined][] = [
    ['DATABASE_URL', env.DATABASE_URL],
    ['EVENTS_RELAY_DATABASE_URL', env.EVENTS_RELAY_DATABASE_URL],
    ['ATTACHMENT_SWEEPER_DATABASE_URL', env.ATTACHMENT_SWEEPER_DATABASE_URL],
  ];
  for (const [variable, value] of connections) {
    // This rule also runs when a field failed its own check. An unreadable URL is already
    // reported under its variable name, and parsing it here would throw instead.
    if (value !== undefined && URL.canParse(value)) {
      checkProductionConnection(variable, new URL(value), context);
    }
  }
  if (isRelayLogin(env.DATABASE_URL)) {
    context.addIssue({
      code: 'custom',
      path: ['DATABASE_URL'],
      message: 'must not use the event relay role; connect as the runtime role',
    });
  }
});

/**
 * The image bakes in NODE_ENV=production, so every process must be told its profile: an unset one
 * must stop startup rather than pick a default, and `local` would turn the guards off.
 */
export function checkProductionProfile(
  env: { readonly NODE_ENV: string; readonly DEPLOYMENT_PROFILE?: DeploymentProfile | undefined },
  context: z.core.$RefinementCtx,
): void {
  if (env.NODE_ENV !== 'production') {
    return;
  }
  if (env.DEPLOYMENT_PROFILE === undefined) {
    // Only `demo` and `production` are valid here.
    const allowed = DEPLOYMENT_PROFILES.filter((profile) => profile !== 'local').join(', ');
    context.addIssue({
      code: 'custom',
      path: ['DEPLOYMENT_PROFILE'],
      message: `must be set explicitly when NODE_ENV=production (one of: ${allowed}); there is no default in production`,
    });
  } else if (env.DEPLOYMENT_PROFILE === 'local') {
    context.addIssue({
      code: 'custom',
      path: ['DEPLOYMENT_PROFILE'],
      message: 'must not be "local" when NODE_ENV is production',
    });
  }
}

/** Time the relay keeps in hand before a lease runs out, beyond the publish timeout (ADR-0013 D2). */
export const RELAY_LEASE_MARGIN_MS = 5_000;
/** Time of a lease the claim itself may use before the relay measures what is left. */
const RELAY_CLAIM_ALLOWANCE_MS = 1_000;

/**
 * A shorter lease makes the relay drop every batch it claims (`lease_too_short`), so nothing is
 * ever published. One rule for the API and the relay configuration.
 */
export function checkRelayLease(
  env: {
    readonly EVENTS_RELAY_LEASE_SECONDS: number;
    readonly EVENTS_RELAY_PUBLISH_TIMEOUT_MS: number;
  },
  context: z.core.$RefinementCtx,
): void {
  const needed =
    env.EVENTS_RELAY_PUBLISH_TIMEOUT_MS + RELAY_LEASE_MARGIN_MS + RELAY_CLAIM_ALLOWANCE_MS;
  if (env.EVENTS_RELAY_LEASE_SECONDS * 1_000 < needed) {
    context.addIssue({
      code: 'custom',
      path: ['EVENTS_RELAY_LEASE_SECONDS'],
      message: 'must exceed EVENTS_RELAY_PUBLISH_TIMEOUT_MS by at least 6 seconds',
    });
  }
}

const isRelayLogin = (url: string): boolean =>
  URL.canParse(url) && decodeURIComponent(new URL(url).username) === EVENT_RELAY_ROLE;

export function checkProductionConnection(
  variable: string,
  url: URL,
  context: z.core.$RefinementCtx,
): void {
  if (decodeURIComponent(url.username) === MIGRATION_OWNER_ROLE) {
    context.addIssue({
      code: 'custom',
      path: [variable],
      message: 'must not use the migration owner role; connect as the runtime role',
    });
  }
  if (DEV_DEFAULT_PASSWORDS.has(decodeURIComponent(url.password))) {
    context.addIssue({
      code: 'custom',
      path: [variable],
      message: 'must not use a local-development default password outside the local profile',
    });
  }
}

export type Env = z.infer<typeof envSchema>;

/**
 * The profile in force. Fail closed: only an explicit setting, or the test runner (`NODE_ENV=test`),
 * yields `local`. A deployment that forgets both gets `production` and its stricter rules.
 */
export function effectiveProfile(
  env: Pick<Env, 'NODE_ENV' | 'DEPLOYMENT_PROFILE'>,
): DeploymentProfile {
  return env.DEPLOYMENT_PROFILE ?? (env.NODE_ENV === 'test' ? 'local' : 'production');
}

/** The scanner in force: explicit, else the signature scanner for `local` only. Fail closed elsewhere. */
function effectiveScanner(
  env: Pick<Env, 'NODE_ENV' | 'DEPLOYMENT_PROFILE' | 'ATTACHMENT_SCANNER'>,
): 'local-signature' | 'none' {
  return env.ATTACHMENT_SCANNER ?? (effectiveProfile(env) === 'local' ? 'local-signature' : 'none');
}

export interface AttachmentConfig {
  readonly maxSizeBytes: number;
  /** Lower-case media types, without parameters. Anything else is refused. */
  readonly allowedContentTypes: readonly string[];
  readonly urlTtlSeconds: number;
  readonly maxConcurrentCompletions: number;
  /** Seconds after which an unconfirmed upload counts as abandoned. */
  readonly pendingMaxAgeSeconds: number;
  readonly sweeper: {
    /** Unset for a process that does not run the sweeper. */
    readonly databaseUrl: string | undefined;
    readonly batchSize: number;
  };
  readonly scan: {
    readonly engine: 'local-signature' | 'none';
    readonly maxAttempts: number;
    readonly maxBytes: number;
  };
}

/** Typed, immutable configuration handed to the rest of the application. */
export interface AppConfig {
  readonly serviceName: 'api';
  readonly version: string;
  readonly nodeEnv: Env['NODE_ENV'];
  readonly isProduction: boolean;
  /** `local`, `demo` (synthetic data only) or `production`. */
  readonly deploymentProfile: DeploymentProfile;
  readonly logLevel: Env['LOG_LEVEL'];
  /** Security-event log lines carry the client IP. Never ordinary lines, spans, metrics or audit. */
  readonly securityLogClientIp: boolean;
  /** OpenTelemetry settings (ADR-0018). */
  readonly telemetry: ReturnType<typeof toTelemetryConfig>;
  /** Key settings (ADR-0012). Holds the development root key: never log it. */
  readonly crypto: ReturnType<typeof toCryptoConfig>;
  readonly server: { readonly host: string; readonly port: number };
  /** Swagger UI is served in the `local` profile only, and never with `NODE_ENV=production`. */
  readonly swaggerUiEnabled: boolean;
  /**
   * Reverse proxies between the internet and this process whose `X-Forwarded-For`
   * entries are trusted: 0 (none, the default) or 1 behind the ALB. Trusting more
   * hops than exist lets a client spoof its address.
   */
  readonly trustProxyHops: number;
  /** Upper bound for the readiness probe's dependency checks. */
  readonly readinessTimeoutMs: number;
  readonly database: {
    readonly url: string;
    readonly poolMax: number;
    readonly connectTimeoutMs: number;
    readonly statementTimeoutMs: number;
  };
  /** Generic S3-compatible storage, or null when none is configured (only allowed in the `local` profile). */
  readonly objectStorage: ObjectStorageConfig | null;
  readonly attachments: AttachmentConfig;
  /** Device attendance ingest (ADR-0010, L-053). */
  readonly attendance: AttendanceConfig;
  /** Event transport settings (ADR-0013). The URLs are unset for a process that does not run the relay or workers. */
  readonly events: {
    readonly valkeyUrl: string | undefined;
    readonly relayDatabaseUrl: string | undefined;
    readonly relay: {
      readonly batchSize: number;
      readonly leaseSeconds: number;
      readonly pollIntervalMs: number;
      readonly publishTimeoutMs: number;
      readonly maxClaims: number;
      readonly maxRefundedFailures: number;
      readonly queueWaitingLimit: number;
      readonly valkeyPolicyCheckIntervalMs: number;
    };
  };
}

export interface ObjectStorageConfig {
  /** Omitted for AWS S3; set for R2, MinIO and other S3-compatible providers. */
  readonly endpoint: string | undefined;
  readonly region: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly forcePathStyle: boolean;
  /** Signs client uploads only. Equals the API identity in the `local` profile when unset. */
  readonly upload: StorageIdentity;
}

function toObjectStorage(env: Env): ObjectStorageConfig | null {
  const { S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = env;
  if (
    S3_REGION === undefined ||
    S3_BUCKET === undefined ||
    S3_ACCESS_KEY_ID === undefined ||
    S3_SECRET_ACCESS_KEY === undefined
  ) {
    return null;
  }
  const api = { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY };
  return {
    endpoint: env.S3_ENDPOINT,
    region: S3_REGION,
    bucket: S3_BUCKET,
    ...api,
    forcePathStyle: env.S3_FORCE_PATH_STYLE === 'true',
    upload: uploadIdentity(env, api),
  };
}

function toAttachments(env: Env): AttachmentConfig {
  return {
    maxSizeBytes: env.ATTACHMENT_MAX_SIZE_BYTES,
    allowedContentTypes: env.ATTACHMENT_ALLOWED_CONTENT_TYPES,
    urlTtlSeconds: env.ATTACHMENT_URL_TTL_SECONDS,
    maxConcurrentCompletions: env.ATTACHMENT_MAX_CONCURRENT_COMPLETIONS,
    pendingMaxAgeSeconds: env.ATTACHMENT_PENDING_MAX_AGE_SECONDS,
    sweeper: {
      databaseUrl: env.ATTACHMENT_SWEEPER_DATABASE_URL,
      batchSize: env.ATTACHMENT_SWEEPER_BATCH_SIZE,
    },
    scan: {
      engine: effectiveScanner(env),
      maxAttempts: env.ATTACHMENT_SCAN_MAX_ATTEMPTS,
      maxBytes: env.ATTACHMENT_SCAN_MAX_BYTES,
    },
  };
}

export function toAppConfig(env: Env): AppConfig {
  const isProduction = env.NODE_ENV === 'production';
  return {
    serviceName: 'api',
    version: env.APP_VERSION,
    nodeEnv: env.NODE_ENV,
    isProduction,
    deploymentProfile: effectiveProfile(env),
    logLevel: env.LOG_LEVEL,
    securityLogClientIp:
      env.SECURITY_LOG_CLIENT_IP === undefined
        ? effectiveProfile(env) === 'production'
        : env.SECURITY_LOG_CLIENT_IP === 'true',
    telemetry: toTelemetryConfig(env, effectiveProfile(env)),
    crypto: toCryptoConfig(env),
    server: { host: env.HOST, port: env.PORT },
    swaggerUiEnabled: !isProduction && effectiveProfile(env) === 'local',
    trustProxyHops: env.TRUST_PROXY_HOPS,
    readinessTimeoutMs: env.READINESS_TIMEOUT_MS,
    database: {
      url: env.DATABASE_URL,
      poolMax: env.DATABASE_POOL_MAX,
      connectTimeoutMs: env.DATABASE_CONNECT_TIMEOUT_MS,
      statementTimeoutMs: env.DATABASE_STATEMENT_TIMEOUT_MS,
    },
    objectStorage: toObjectStorage(env),
    attachments: toAttachments(env),
    attendance: toAttendanceConfig(env),
    events: {
      valkeyUrl: env.VALKEY_URL,
      relayDatabaseUrl: env.EVENTS_RELAY_DATABASE_URL,
      relay: {
        batchSize: env.EVENTS_RELAY_BATCH_SIZE,
        leaseSeconds: env.EVENTS_RELAY_LEASE_SECONDS,
        pollIntervalMs: env.EVENTS_RELAY_POLL_INTERVAL_MS,
        publishTimeoutMs: env.EVENTS_RELAY_PUBLISH_TIMEOUT_MS,
        maxClaims: env.EVENTS_RELAY_MAX_CLAIMS,
        maxRefundedFailures: env.EVENTS_RELAY_MAX_REFUNDED_FAILURES,
        queueWaitingLimit: env.EVENTS_QUEUE_WAITING_LIMIT,
        valkeyPolicyCheckIntervalMs: env.EVENTS_VALKEY_POLICY_CHECK_INTERVAL_MS,
      },
    },
  };
}
