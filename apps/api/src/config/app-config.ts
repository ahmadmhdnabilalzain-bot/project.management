import type { ClientSettings } from '@pm/client-config';
import type { ModuleSwitches } from '@pm/contracts';
import { z } from 'zod';
import {
  type AttendanceConfig,
  attendanceEnvShape,
  toAttendanceConfig,
} from './attendance-config.js';
import {
  type ContactSealingConfig,
  contactSealingEnvShape,
  toContactSealing,
} from './mail-config.js';
import { blankToUndefined } from './env-values.js';
import {
  certificateCheckEnvShape,
  checkCertificateVerification,
  checkDatabaseTransport,
  checkObjectStorageTransport,
  checkValkeyTransport,
  databaseTransportEnvShape,
  objectStorageTransportEnvShape,
  sessionValkeyTransportEnvShape,
  valkeyTransportEnvShape,
} from './transport-security.js';
import {
  type InstallationIdentity,
  checkInstallationEnv,
  installationEnvShape,
} from './installation-config.js';
import {
  DEV_DEFAULT_OIDC_SECRETS,
  DEV_DEFAULT_PASSWORDS,
  DEV_DEFAULT_STORAGE_SECRETS,
} from '../platform/redaction/development-defaults.js';
import { MIN_REDACTABLE_LENGTH } from '../platform/redaction/registered-values.js';
import { checkCryptoEnv, cryptoEnvShape, toCryptoConfig } from './crypto-config.js';
import { checkKeyStoreEnv, keyStoreEnvShape, toKeyStoreConfig } from './key-store-config.js';
import { checkTelemetryEnv, telemetryEnvShape, toTelemetryConfig } from './telemetry-config.js';
import { moduleSwitchEnvShape } from './module-switch-config.js';
import {
  CLAMAV_MAX_SCAN_BYTES,
  checkScannerEnv,
  effectiveScanner,
  type ScanConfig,
  scannerEnvShape,
  toScanConfig,
} from './scanner-config.js';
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

/** A DXF drawing, accepted only where the installation converts drawings. */
const DXF_MEDIA_TYPE = 'image/vnd.dxf';
/** An IFC model, accepted only where the installation converts models. */
const IFC_MEDIA_TYPE = 'application/x-step';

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
export { blankToUndefined };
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
  ...installationEnvShape,
  ...keyStoreEnvShape,
  ...databaseTransportEnvShape,
  ...objectStorageTransportEnvShape,
  ...valkeyTransportEnvShape,
  ...sessionValkeyTransportEnvShape,
  ...certificateCheckEnvShape,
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
  ATTACHMENT_MAX_SIZE_BYTES: integerVariable(1, CLAMAV_MAX_SCAN_BYTES).default(104_857_600),
  /** A DXF drawing may be uploaded and is converted to PDF. Needs the converter in the worker. */
  DRAWING_CONVERSION_ENABLED: z.enum(['true', 'false']).default('false'),
  /** An IFC model may be uploaded and is converted for the viewer, by the worker. */
  MODEL_CONVERSION_ENABLED: z.enum(['true', 'false']).default('false'),
  ATTACHMENT_ALLOWED_CONTENT_TYPES: commaSeparatedList.default(() => [
    ...DEFAULT_ATTACHMENT_CONTENT_TYPES.split(','),
  ]),
  /**
   * Lifetime of a presigned upload URL: 5 minutes at most (threat model T-18). A link that reads a
   * file lives at most 60 seconds (ADR-0007), whatever this says; a lower value shortens it too.
   */
  ATTACHMENT_URL_TTL_SECONDS: integerVariable(10, 300).default(300),
  /** Large files hashed at once in one process; each holds memory and a storage connection. */
  ATTACHMENT_MAX_CONCURRENT_COMPLETIONS: integerVariable(1, 64).default(4),
  ...attendanceEnvShape,
  ...contactSealingEnvShape,
  ...scannerEnvShape,
  /** What kind of client this installation serves. Unset means government: AI stays off. */
  AI_CLIENT_SECTOR: z.enum(['commercial', 'government']).default('government'),
  ...moduleSwitchEnvShape,
  // Event transport (ADR-0013). Only the relay and worker processes need these; the API does not.
  VALKEY_URL: z.url({ protocol: /^rediss?$/ }).optional(),
  /** Connection of the relay's own database role (`pm_relay`), separate from the API's (T-35). */
  EVENTS_RELAY_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  /** Declared only to be refused: the login of the worker's timer job. */
  WORKFLOW_TIMER_DATABASE_URL: z.string().optional(),
  /** Declared only to be refused: the login of the worker's audit verification. */
  AUDIT_VERIFY_DATABASE_URL: z.string().optional(),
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
  // Browser session (ADR-0011). All-or-nothing: setting any module-specific variable (see
  // AUTH_SWITCH_KEYS) requires all seven below, and a partial set is refused at startup.
  // OIDC_ISSUER_URL, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET alone (as the Helm chart sets them
  // today) leave the module off.
  /** The one public origin of the web app and the API, e.g. `https://app.example.com`. No path. */
  PUBLIC_ORIGIN: z.preprocess(blankToUndefined, z.url({ protocol: /^https?$/ }).optional()),
  OIDC_ISSUER_URL: z.preprocess(blankToUndefined, z.url({ protocol: /^https?$/ }).optional()),
  OIDC_CLIENT_ID: optionalText,
  OIDC_CLIENT_SECRET: optionalText,
  /** The Valkey instance that holds sessions: `noeviction` and AOF (ADR-0011 provider requirements). */
  SESSION_VALKEY_URL: z.preprocess(blankToUndefined, z.url({ protocol: /^rediss?$/ }).optional()),
  /**
   * `local`: a key-encryption key from the environment (local and demo only; refused in production).
   * `managed`: a KMS or Vault Transit port. No adapter exists yet (ADR-0011 slice 2), so the API
   * refuses to start with it: production stays undeployable until one lands.
   */
  SESSION_KEY_PROVIDER: z.enum(['local', 'managed']).default('local'),
  /** Base64 of 32 random bytes: the local provider's key-encryption key. Never commit one. */
  SESSION_LOCAL_KEK: optionalText,
  /** Pepper for the keyed hash of client addresses in audit events (ADR-0011 D11). */
  AUTH_IP_PEPPER: optionalText,
  SESSION_IDLE_SECONDS: integerVariable(60, 86_400).default(1_800),
  SESSION_ABSOLUTE_SECONDS: integerVariable(300, 604_800).default(43_200),
  SESSION_MAX_PER_IDENTITY: integerVariable(1, 50).default(5),
  STEP_UP_MAX_AGE_SECONDS: integerVariable(30, 3_600).default(300),
  CLOCK_LEEWAY_SECONDS: integerVariable(0, 60).default(30),
  MAX_PENDING_LOGIN_TX: integerVariable(10, 1_000_000).default(50_000),
});

/** Setting any of these switches the auth-session module on, so all of AUTH_REQUIRED_KEYS must then be set. */
const AUTH_SWITCH_KEYS = [
  'PUBLIC_ORIGIN',
  'SESSION_VALKEY_URL',
  'SESSION_LOCAL_KEK',
  'AUTH_IP_PEPPER',
] as const;

/** Variables that must all be set once the module is switched on. */
const AUTH_REQUIRED_KEYS = [
  'PUBLIC_ORIGIN',
  'OIDC_ISSUER_URL',
  'OIDC_CLIENT_ID',
  'OIDC_CLIENT_SECRET',
  'SESSION_VALKEY_URL',
  'AUTH_IP_PEPPER',
] as const;

const S3_REQUIRED_KEYS = [
  'S3_REGION',
  'S3_BUCKET',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
] as const;

const MIGRATION_OWNER_ROLE = 'pm_migrator';
const EVENT_RELAY_ROLE = 'pm_relay';

/** The signature scanner reads a whole file into memory, so it cannot take larger ones. */
const LOCAL_SCANNER_MAX_BYTES = 104_857_600;

/** One upload limit: a file the API accepts is a file the bound scanner can judge. */
function checkScannerCeiling(
  env: Parameters<typeof effectiveScanner>[0] & { readonly ATTACHMENT_MAX_SIZE_BYTES: number },
  profile: string,
  context: z.core.$RefinementCtx,
): void {
  if (
    effectiveScanner(env, profile) === 'local-signature' &&
    env.ATTACHMENT_MAX_SIZE_BYTES > LOCAL_SCANNER_MAX_BYTES
  ) {
    context.addIssue({
      code: 'custom',
      path: ['ATTACHMENT_MAX_SIZE_BYTES'],
      message: `must be at most ${String(LOCAL_SCANNER_MAX_BYTES)} with the local-signature scanner`,
    });
  }
}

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
  checkAuthConfig(env, context);
  checkTelemetryEnv(env, effectiveProfile(env), context);
  checkUploadIdentity(env, storageRequired, context);
  checkUploadProvider(env, effectiveProfile(env) === 'production', context);
  checkCryptoEnv(env, effectiveProfile(env), context);
  checkKeyStoreEnv(env, effectiveProfile(env), context);
  checkRelayLease(env, context);
  checkInstallationEnv(env, effectiveProfile(env), context);
  checkScannerEnv(env, effectiveProfile(env), context);
  checkScannerCeiling(env, effectiveProfile(env), context);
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
  if (env.DATABASE_MIGRATION_URL !== undefined) {
    context.addIssue({
      code: 'custom',
      path: ['DATABASE_MIGRATION_URL'],
      message:
        'must be unset when the API runs outside the local profile (it is for the pre-deploy migration only)',
    });
  }
  if (effectiveProfile(env) === 'production') {
    checkRedactable('S3_SECRET_ACCESS_KEY', env.S3_SECRET_ACCESS_KEY, context);
    checkRedactable('S3_UPLOAD_SECRET_ACCESS_KEY', env.S3_UPLOAD_SECRET_ACCESS_KEY, context);
    checkRedactable('OIDC_CLIENT_SECRET', env.OIDC_CLIENT_SECRET, context);
    for (const variable of ['DATABASE_URL', 'VALKEY_URL', 'SESSION_VALKEY_URL'] as const) {
      checkUrlPassword(variable, env[variable], context);
    }
    checkTransport(env, context);
  }
  // This rule also runs when a field failed its own check. An unreadable URL is already
  // reported under its variable name, and parsing it here would throw instead.
  if (URL.canParse(env.DATABASE_URL)) {
    checkProductionConnection('DATABASE_URL', new URL(env.DATABASE_URL), context);
  }
  if (env.WORKFLOW_TIMER_DATABASE_URL !== undefined) {
    context.addIssue({
      code: 'custom',
      path: ['WORKFLOW_TIMER_DATABASE_URL'],
      message:
        'must be unset when the API runs outside the local profile (only the worker holds it)',
    });
  }
  if (env.AUDIT_VERIFY_DATABASE_URL !== undefined) {
    context.addIssue({
      code: 'custom',
      path: ['AUDIT_VERIFY_DATABASE_URL'],
      message:
        'must be unset when the API runs outside the local profile (only the worker holds it)',
    });
  }
  if (env.EVENTS_RELAY_DATABASE_URL !== undefined && URL.canParse(env.EVENTS_RELAY_DATABASE_URL)) {
    context.addIssue({
      code: 'custom',
      path: ['EVENTS_RELAY_DATABASE_URL'],
      message:
        'must be unset when the API runs outside the local profile (only the relay holds it)',
    });
  }
  if (isRelayLogin(env.DATABASE_URL)) {
    context.addIssue({
      code: 'custom',
      path: ['DATABASE_URL'],
      message: 'must not use the event relay role; connect as the runtime role',
    });
  }
});

/** The servers this process is given. It opens no connection with VALKEY_URL, but holds it. */
function checkTransport(env: Env, context: z.core.$RefinementCtx): void {
  checkDatabaseTransport(
    {
      variable: 'DATABASE_URL',
      url: env.DATABASE_URL,
      allowPlaintext: env.DATABASE_ALLOW_PLAINTEXT,
    },
    context,
  );
  checkValkeyTransport(
    { variable: 'VALKEY_URL', url: env.VALKEY_URL, allowPlaintext: env.VALKEY_ALLOW_PLAINTEXT },
    'VALKEY_ALLOW_PLAINTEXT',
    context,
  );
  checkValkeyTransport(
    {
      variable: 'SESSION_VALKEY_URL',
      url: env.SESSION_VALKEY_URL,
      allowPlaintext: env.SESSION_VALKEY_ALLOW_PLAINTEXT,
    },
    'SESSION_VALKEY_ALLOW_PLAINTEXT',
    context,
  );
  checkObjectStorageTransport(
    { variable: 'S3_ENDPOINT', url: env.S3_ENDPOINT, allowPlaintext: env.S3_ALLOW_PLAINTEXT },
    context,
  );
  checkCertificateVerification(env, context);
}

const VALKEY_DEFAULT_PORT = '6379';

/**
 * Host and port, not the strings: another database number, password or scheme on one server
 * still shares its memory and its eviction policy.
 */
function isSameValkeyServer(first: string, second: string): boolean {
  if (!URL.canParse(first) || !URL.canParse(second)) {
    return first === second;
  }
  const serverOf = (url: string): string => {
    const { hostname, port } = new URL(url);
    const host = hostname.toLowerCase().replace(/\.$/, '');
    return `${host}:${port === '' ? VALKEY_DEFAULT_PORT : String(Number(port))}`;
  };
  return serverOf(first) === serverOf(second);
}

function checkAuthConfig(env: Env, context: z.core.$RefinementCtx): void {
  const anyAuth = AUTH_SWITCH_KEYS.some((key) => env[key] !== undefined);
  // Like object storage, sign-in is mandatory outside the local profile (and always under
  // NODE_ENV=production): a demo or production deployment with the module silently off would
  // serve an API nobody can sign in to.
  const authRequired = env.NODE_ENV === 'production' || effectiveProfile(env) !== 'local';
  if (!anyAuth && !authRequired) {
    return;
  }
  for (const key of AUTH_REQUIRED_KEYS) {
    if (env[key] === undefined) {
      context.addIssue({
        code: 'custom',
        path: [key],
        message: authRequired
          ? 'is required in every profile except local: the browser-session module must be configured (ADR-0011)'
          : 'is required: set the browser-session variables together (ADR-0011)',
      });
    }
  }
  if (
    authRequired &&
    env.SESSION_VALKEY_URL !== undefined &&
    env.VALKEY_URL !== undefined &&
    isSameValkeyServer(env.SESSION_VALKEY_URL, env.VALKEY_URL)
  ) {
    context.addIssue({
      code: 'custom',
      path: ['SESSION_VALKEY_URL'],
      message:
        'must be a different Valkey instance from VALKEY_URL outside the local profile: sessions need maxmemory-policy noeviction and must not share memory with queues (ADR-0011)',
    });
  }
  if (env.SESSION_KEY_PROVIDER === 'local' && env.SESSION_LOCAL_KEK === undefined) {
    context.addIssue({
      code: 'custom',
      path: ['SESSION_LOCAL_KEK'],
      message: 'is required when SESSION_KEY_PROVIDER is "local"',
    });
  }
  // A value that is no URL has its issue from the schema already; `new URL` would throw over it.
  if (env.PUBLIC_ORIGIN !== undefined && URL.canParse(env.PUBLIC_ORIGIN)) {
    const origin = new URL(env.PUBLIC_ORIGIN);
    if (origin.origin !== env.PUBLIC_ORIGIN) {
      context.addIssue({
        code: 'custom',
        path: ['PUBLIC_ORIGIN'],
        message:
          'must be an origin only: scheme, host and optional port, with no path or trailing slash',
      });
    }
    if (origin.protocol !== 'https:' && effectiveProfile(env) !== 'local') {
      context.addIssue({
        code: 'custom',
        path: ['PUBLIC_ORIGIN'],
        message: 'must use https outside the local profile',
      });
    }
  }
  // Checked only once browser sessions are configured; without them the issuer is not used.
  if (
    env.PUBLIC_ORIGIN !== undefined &&
    env.OIDC_ISSUER_URL !== undefined &&
    URL.canParse(env.OIDC_ISSUER_URL) &&
    new URL(env.OIDC_ISSUER_URL).protocol !== 'https:' &&
    effectiveProfile(env) !== 'local'
  ) {
    context.addIssue({
      code: 'custom',
      path: ['OIDC_ISSUER_URL'],
      message: 'must use https outside the local profile',
    });
  }
  if (
    env.SESSION_LOCAL_KEK !== undefined &&
    Buffer.from(env.SESSION_LOCAL_KEK, 'base64').length !== 32
  ) {
    context.addIssue({
      code: 'custom',
      path: ['SESSION_LOCAL_KEK'],
      message: 'must be base64 of exactly 32 bytes',
    });
  }
  if (env.AUTH_IP_PEPPER !== undefined && env.AUTH_IP_PEPPER.length < 16) {
    context.addIssue({
      code: 'custom',
      path: ['AUTH_IP_PEPPER'],
      message: 'must be at least 16 characters',
    });
  }
  if (env.SESSION_IDLE_SECONDS > env.SESSION_ABSOLUTE_SECONDS) {
    context.addIssue({
      code: 'custom',
      path: ['SESSION_IDLE_SECONDS'],
      message: 'must not exceed SESSION_ABSOLUTE_SECONDS',
    });
  }
  if (effectiveProfile(env) === 'production') {
    // ADR-0011 provider requirement 4: the key-encryption key must not sit in process memory in
    // production.
    if (env.SESSION_KEY_PROVIDER === 'local') {
      context.addIssue({
        code: 'custom',
        path: ['SESSION_KEY_PROVIDER'],
        message:
          'must not be "local" in the production profile (ADR-0011 provider requirement 4): use "managed" and set KEY_STORE_URL and SESSION_KEY_STORE_TOKEN_FILE',
      });
    }
    if (
      env.OIDC_CLIENT_SECRET !== undefined &&
      DEV_DEFAULT_OIDC_SECRETS.has(env.OIDC_CLIENT_SECRET)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['OIDC_CLIENT_SECRET'],
        message: 'must not use a local-development default secret in production',
      });
    }
  }
}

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

/**
 * The log removes a process's own passwords by value, and a shorter one cannot be removed that way
 * (RULINGS §15), so production refuses it. No password at all is left to the server to decide.
 */
function checkRedactable(
  variable: string,
  value: string | undefined,
  context: z.core.$RefinementCtx,
): void {
  if (value !== undefined && value !== '' && value.length < MIN_REDACTABLE_LENGTH) {
    context.addIssue({
      code: 'custom',
      path: [variable],
      message: `must have a password of at least ${String(MIN_REDACTABLE_LENGTH)} characters in the production profile`,
    });
  }
}

/** As {@link checkRedactable}, for the password inside a connection URL. */
export function checkUrlPassword(
  variable: string,
  url: string | undefined,
  context: z.core.$RefinementCtx,
): void {
  if (url !== undefined && URL.canParse(url)) {
    checkRedactable(variable, decodeURIComponent(new URL(url).password), context);
  }
}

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

export interface AttachmentConfig {
  readonly maxSizeBytes: number;
  /** Lower-case media types, without parameters. Anything else is refused. */
  readonly allowedContentTypes: readonly string[];
  /** `DRAWING_CONVERSION_ENABLED`: DXF uploads are accepted and converted. */
  readonly drawingConversion: boolean;
  /** `MODEL_CONVERSION_ENABLED`: IFC uploads are accepted and converted. */
  readonly modelConversion: boolean;
  /** Upload links. Read links are capped at 60 seconds: see `attachment-link-lifetime.ts`. */
  readonly urlTtlSeconds: number;
  readonly maxConcurrentCompletions: number;
  readonly scan: ScanConfig;
}

/** Typed, immutable configuration handed to the rest of the application. */
export interface AppConfig extends InstallationIdentity {
  /** The client folder's settings and switched-off modules (`client/`, L-059). */
  readonly clientFolder: ClientSettings;
  readonly serviceName: 'api';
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
  /** The key store (OpenBao). Null when no key provider uses it. */
  readonly keyStore: ReturnType<typeof toKeyStoreConfig>;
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
  /** Browser-session (BFF) settings, or null when the auth-session module is not configured. */
  readonly auth: AuthConfig | null;
  readonly attachments: AttachmentConfig;
  /** Device attendance ingest (ADR-0010, L-053). */
  readonly attendance: AttendanceConfig;
  /** Seals the addresses of contacts; `null`: none can be added. */
  readonly contactSealing: ContactSealingConfig | null;
  /** Which modules this installation has off (L-059, L-060). */
  readonly moduleSwitches: ModuleSwitches;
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
  /** AI is off for government clients and cannot be switched on. */
  readonly aiClientSector: 'commercial' | 'government';
}

/** Browser-session settings (ADR-0011). `null` in `AppConfig` when the auth-session module is off. */
export interface AuthConfig {
  /** Exact origin, no trailing slash; the redirect URI and the CSRF `Origin` check use it. */
  readonly publicOrigin: string;
  readonly oidc: {
    readonly issuer: string;
    readonly clientId: string;
    readonly clientSecret: string;
  };
  readonly sessionValkeyUrl: string;
  readonly keyProvider: 'local' | 'managed';
  /** Raw 32-byte key-encryption key of the local provider. */
  /** Set only for the `local` provider. */
  readonly localKeyEncryptionKey: Buffer | null;
  readonly ipPepper: string;
  readonly idleSeconds: number;
  readonly absoluteSeconds: number;
  readonly maxSessionsPerIdentity: number;
  readonly stepUpMaxAgeSeconds: number;
  readonly clockLeewaySeconds: number;
  readonly maxPendingLoginTransactions: number;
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
    allowedContentTypes: [
      ...env.ATTACHMENT_ALLOWED_CONTENT_TYPES,
      ...(env.DRAWING_CONVERSION_ENABLED === 'true' ? [DXF_MEDIA_TYPE] : []),
      ...(env.MODEL_CONVERSION_ENABLED === 'true' ? [IFC_MEDIA_TYPE] : []),
    ],
    drawingConversion: env.DRAWING_CONVERSION_ENABLED === 'true',
    modelConversion: env.MODEL_CONVERSION_ENABLED === 'true',
    urlTtlSeconds: env.ATTACHMENT_URL_TTL_SECONDS,
    maxConcurrentCompletions: env.ATTACHMENT_MAX_CONCURRENT_COMPLETIONS,
    scan: toScanConfig(env, effectiveProfile(env)),
  };
}

function toAuth(env: Env): AuthConfig | null {
  const {
    PUBLIC_ORIGIN,
    OIDC_ISSUER_URL,
    OIDC_CLIENT_ID,
    OIDC_CLIENT_SECRET,
    SESSION_VALKEY_URL,
    SESSION_LOCAL_KEK,
    AUTH_IP_PEPPER,
  } = env;
  if (
    PUBLIC_ORIGIN === undefined ||
    OIDC_ISSUER_URL === undefined ||
    OIDC_CLIENT_ID === undefined ||
    OIDC_CLIENT_SECRET === undefined ||
    SESSION_VALKEY_URL === undefined ||
    AUTH_IP_PEPPER === undefined
  ) {
    return null;
  }
  return {
    publicOrigin: PUBLIC_ORIGIN,
    oidc: { issuer: OIDC_ISSUER_URL, clientId: OIDC_CLIENT_ID, clientSecret: OIDC_CLIENT_SECRET },
    sessionValkeyUrl: SESSION_VALKEY_URL,
    keyProvider: env.SESSION_KEY_PROVIDER,
    localKeyEncryptionKey:
      SESSION_LOCAL_KEK === undefined ? null : Buffer.from(SESSION_LOCAL_KEK, 'base64'),
    ipPepper: AUTH_IP_PEPPER,
    idleSeconds: env.SESSION_IDLE_SECONDS,
    absoluteSeconds: env.SESSION_ABSOLUTE_SECONDS,
    maxSessionsPerIdentity: env.SESSION_MAX_PER_IDENTITY,
    stepUpMaxAgeSeconds: env.STEP_UP_MAX_AGE_SECONDS,
    clockLeewaySeconds: env.CLOCK_LEEWAY_SECONDS,
    maxPendingLoginTransactions: env.MAX_PENDING_LOGIN_TX,
  };
}

export function toAppConfig(
  env: Env,
): Omit<AppConfig, 'clientFolder' | 'moduleSwitches' | keyof InstallationIdentity> {
  const isProduction = env.NODE_ENV === 'production';
  return {
    serviceName: 'api',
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
    keyStore: toKeyStoreConfig(env),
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
    auth: toAuth(env),
    attachments: toAttachments(env),
    attendance: toAttendanceConfig(env),
    contactSealing: toContactSealing(env),
    aiClientSector: env.AI_CLIENT_SECTOR,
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
