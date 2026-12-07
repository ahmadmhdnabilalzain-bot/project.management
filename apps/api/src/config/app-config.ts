import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/**
 * Every environment variable the API reads. This schema is the single source
 * of truth: docs/development.md documents the same table.
 */
/**
 * Integer environment variable. An empty value is invalid rather than silently
 * becoming 0, so a blank template entry fails at startup instead of changing behaviour.
 */
const integerVariable = (min: number, max: number) =>
  z.preprocess(
    (value) => (value === '' ? Number.NaN : value),
    z.coerce.number().int().min(min).max(max),
  );

/** Where this deployment runs. Gates demo-only behaviour; never a security boundary on its own. */
export const DEPLOYMENT_PROFILES = ['local', 'demo', 'production'] as const;
export type DeploymentProfile = (typeof DEPLOYMENT_PROFILES)[number];

/** An optional variable: unset and blank both mean "not configured", anything else is validated. */
const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;
const optionalText = z.preprocess(blankToUndefined, z.string().min(1).optional());

const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: integerVariable(1, 65535).default(3000),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  APP_VERSION: z.string().min(1).default('0.0.0-dev'),
  /**
   * Optional outside production (then `local`). In production it MUST be set explicitly:
   * the container image bakes in NODE_ENV=production, so a silent default would run a
   * production deployment as `local`. Enforced in the refinement below.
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
  S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).default('false'),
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
const DEV_DEFAULT_PASSWORDS = new Set([
  'pm_app_dev',
  'pm_migrator_dev',
  'pm_relay_dev',
  'postgres_dev',
]);
const MIGRATION_OWNER_ROLE = 'pm_migrator';

/**
 * Production guard: the runtime must connect as the restricted application
 * role with a real password. Messages name the rule, never the value, so a bad
 * URL cannot leak into logs. Hosts such as localhost stay allowed (sidecar DB proxies).
 */
export const envSchema = baseEnvSchema.superRefine((env, context) => {
  // Object storage is all-or-nothing: a half-configured bucket fails at startup, not at first upload.
  const anyS3 =
    env.S3_ENDPOINT !== undefined || S3_REQUIRED_KEYS.some((key) => env[key] !== undefined);
  if (anyS3) {
    for (const key of S3_REQUIRED_KEYS) {
      if (env[key] === undefined) {
        context.addIssue({
          code: 'custom',
          path: [key],
          message: 'is required when any S3_* variable is set',
        });
      }
    }
  }
  const leaseMs = env.EVENTS_RELAY_LEASE_SECONDS * 1_000;
  if (leaseMs < env.EVENTS_RELAY_PUBLISH_TIMEOUT_MS + RELAY_LEASE_MARGIN_MS) {
    context.addIssue({
      code: 'custom',
      path: ['EVENTS_RELAY_LEASE_SECONDS'],
      message: 'must exceed EVENTS_RELAY_PUBLISH_TIMEOUT_MS by at least 5 seconds',
    });
  }
  if (env.NODE_ENV !== 'production') {
    return;
  }
  if (env.DEPLOYMENT_PROFILE === undefined) {
    context.addIssue({
      code: 'custom',
      path: ['DEPLOYMENT_PROFILE'],
      message: `must be set explicitly when NODE_ENV=production (one of: ${DEPLOYMENT_PROFILES.join(', ')}); there is no default in production`,
    });
  }
  if (env.DATABASE_MIGRATION_URL !== undefined) {
    context.addIssue({
      code: 'custom',
      path: ['DATABASE_MIGRATION_URL'],
      message:
        'must be unset when the API runs in production (it is for the pre-deploy migration only)',
    });
  }
  const connections: [string, string | undefined][] = [
    ['DATABASE_URL', env.DATABASE_URL],
    ['EVENTS_RELAY_DATABASE_URL', env.EVENTS_RELAY_DATABASE_URL],
  ];
  for (const [variable, value] of connections) {
    if (value !== undefined) {
      checkProductionConnection(variable, new URL(value), context);
    }
  }
});

/** Time the relay keeps in hand before a lease runs out, beyond the publish timeout (ADR-0013 D2). */
const RELAY_LEASE_MARGIN_MS = 5_000;

function checkProductionConnection(
  variable: string,
  url: URL,
  context: z.core.$RefinementCtx,
): void {
  if (decodeURIComponent(url.username) === MIGRATION_OWNER_ROLE) {
    context.addIssue({
      code: 'custom',
      path: [variable],
      message: 'must not use the migration owner role in production; connect as the runtime role',
    });
  }
  if (DEV_DEFAULT_PASSWORDS.has(decodeURIComponent(url.password))) {
    context.addIssue({
      code: 'custom',
      path: [variable],
      message: 'must not use a local-development default password in production',
    });
  }
}

export type Env = z.infer<typeof envSchema>;

/** Typed, immutable configuration handed to the rest of the application. */
export interface AppConfig {
  readonly serviceName: 'api';
  readonly version: string;
  readonly nodeEnv: Env['NODE_ENV'];
  readonly isProduction: boolean;
  /** `local`, `demo` (synthetic data only) or `production`. */
  readonly deploymentProfile: DeploymentProfile;
  readonly logLevel: Env['LOG_LEVEL'];
  readonly server: { readonly host: string; readonly port: number };
  /** Swagger UI is served outside production only. */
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
  /** Generic S3-compatible storage, or null when none is configured. */
  readonly objectStorage: ObjectStorageConfig | null;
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
  return {
    endpoint: env.S3_ENDPOINT,
    region: S3_REGION,
    bucket: S3_BUCKET,
    accessKeyId: S3_ACCESS_KEY_ID,
    secretAccessKey: S3_SECRET_ACCESS_KEY,
    forcePathStyle: env.S3_FORCE_PATH_STYLE === 'true',
  };
}

export function toAppConfig(env: Env): AppConfig {
  const isProduction = env.NODE_ENV === 'production';
  return {
    serviceName: 'api',
    version: env.APP_VERSION,
    nodeEnv: env.NODE_ENV,
    isProduction,
    deploymentProfile: env.DEPLOYMENT_PROFILE ?? 'local',
    logLevel: env.LOG_LEVEL,
    server: { host: env.HOST, port: env.PORT },
    swaggerUiEnabled: !isProduction,
    trustProxyHops: env.TRUST_PROXY_HOPS,
    readinessTimeoutMs: env.READINESS_TIMEOUT_MS,
    database: {
      url: env.DATABASE_URL,
      poolMax: env.DATABASE_POOL_MAX,
      connectTimeoutMs: env.DATABASE_CONNECT_TIMEOUT_MS,
      statementTimeoutMs: env.DATABASE_STATEMENT_TIMEOUT_MS,
    },
    objectStorage: toObjectStorage(env),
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
