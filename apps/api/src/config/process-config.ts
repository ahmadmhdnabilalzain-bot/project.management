/**
 * Configuration of the background processes (ADR-0013 D11). Each process has its own schema, so it
 * asks only for what it uses and holds only its own secrets: the relay has the signing key and the
 * `pm_relay` login, the worker the verify keys, the `pm_app` login, the `pm_timer` login of its
 * timer job and the `pm_auditor` login of its audit verification. Messages name the variable and the rule, never the value.
 */
import type { ModuleSwitches } from '@pm/contracts';
import { loadClientSettings } from '@pm/client-config';
import { z } from 'zod';
import { registerSensitiveEnvironment } from '../platform/redaction/registered-values.js';
import {
  blankToUndefined,
  checkProductionConnection,
  checkProductionProfile,
  checkRelayLease,
  checkUrlPassword,
  DEPLOYMENT_PROFILES,
  type DeploymentProfile,
  effectiveProfile,
  integerVariable,
  LOG_LEVELS,
  type ObjectStorageConfig,
} from './app-config.js';
import { anchorsConfigured, auditEnvShape, checkAudit, toAnchorStorage } from './audit-config.js';
import {
  certificateCheckEnvShape,
  checkCertificateVerification,
  checkDatabaseTransport,
  checkValkeyTransport,
  databaseTransportEnvShape,
  valkeyTransportEnvShape,
} from './transport-security.js';
import type { SweepMode } from '../platform/jobs/define-job.js';
import {
  type InstallationIdentity,
  checkInstallationEnv,
  installationEnvShape,
} from './installation-config.js';
import { ConfigValidationError } from './load-config.js';
import {
  installationFor,
  processModuleSwitches,
  readingClientFolder,
} from './client-folder-config.js';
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
  type NotificationMailConfig,
  notificationMailEnvShape,
  toNotificationMail,
} from './notification-mail-config.js';
import {
  type ContactSealingConfig,
  contactSealingEnvShape,
  type MailServerConfig,
  mailServerEnvShape,
  mailServerProblem,
  type MailProblem,
  toContactSealing,
  toMailServer,
} from './mail-config.js';
import { checkTelemetryEnv, telemetryEnvShape, toTelemetryConfig } from './telemetry-config.js';
import { toDocumentStorage } from './worker-document-storage.js';
import {
  assertRendererSet,
  checkWorkerRenderer,
  type RendererConnection,
  toWorkerRenderer,
  workerRendererEnvShape,
} from './worker-renderer-config.js';
import {
  checkWorkerStorage,
  toWorkerStorage,
  workerStorageEnvShape,
} from './worker-storage-config.js';
import {
  checkWorkflowTimers,
  toWorkflowTimers,
  workflowTimerEnvShape,
  type WorkflowTimerConfig,
} from './workflow-timer-config.js';

type Environment = Readonly<Record<string, string | undefined>>;

const requiredText = z.string().trim().min(1);
const databaseUrl = z.url({ protocol: /^postgres(ql)?$/ });

const commonShape = {
  /** Declared only to be refused. */
  DATABASE_MIGRATION_URL: z.string().optional(),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DEPLOYMENT_PROFILE: z.enum(DEPLOYMENT_PROFILES).optional(),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  ...installationEnvShape,
  HOST: z.string().min(1).default('0.0.0.0'),
  VALKEY_URL: z.url({ protocol: /^rediss?$/ }),
  ...databaseTransportEnvShape,
  ...valkeyTransportEnvShape,
  ...certificateCheckEnvShape,
  DATABASE_CONNECT_TIMEOUT_MS: integerVariable(100, 60_000).default(5_000),
  DATABASE_STATEMENT_TIMEOUT_MS: integerVariable(100, 300_000).default(10_000),
  DATABASE_POOL_MAX: integerVariable(1, 100).default(10),
  READINESS_TIMEOUT_MS: integerVariable(100, 30_000).default(2_000),
  /** Upper bound of a graceful stop; keep it below the platform's kill grace period. */
  SHUTDOWN_TIMEOUT_MS: integerVariable(1_000, 300_000).default(25_000),
  EVENTS_VALKEY_POLICY_CHECK_INTERVAL_MS: integerVariable(1_000, 3_600_000).default(300_000),
  ...telemetryEnvShape,
  ...moduleSwitchEnvShape,
};

const relayShape = {
  /** Declared only to be refused: the worker's logins. */
  DATABASE_URL: z.string().optional(),
  WORKFLOW_TIMER_DATABASE_URL: z.string().optional(),
  AUDIT_VERIFY_DATABASE_URL: z.string().optional(),
  ...commonShape,
  EVENTS_RELAY_HEALTH_PORT: integerVariable(0, 65535).default(3001),
  EVENTS_RELAY_DATABASE_URL: databaseUrl,
  EVENTS_SIGNING_KEY_ID: requiredText.max(64),
  EVENTS_SIGNING_PRIVATE_KEY: requiredText,
  EVENTS_RELAY_BATCH_SIZE: integerVariable(1, 1_000).default(200),
  EVENTS_RELAY_LEASE_SECONDS: integerVariable(10, 300).default(30),
  EVENTS_RELAY_POLL_INTERVAL_MS: integerVariable(50, 10_000).default(500),
  EVENTS_RELAY_PUBLISH_TIMEOUT_MS: integerVariable(500, 60_000).default(5_000),
  EVENTS_RELAY_MAX_CLAIMS: integerVariable(2, 100).default(10),
  EVENTS_RELAY_MAX_REFUNDED_FAILURES: integerVariable(1, 1_000).default(20),
  EVENTS_QUEUE_WAITING_LIMIT: integerVariable(100, 1_000_000).default(5_000),
  /** How long a published event stays in the outbox. The database refuses less than 3 days. */
  EVENTS_OUTBOX_RETENTION_DAYS: integerVariable(3, 90).default(14),
};

/** The operator command for failed events (`processes/dead-letters.ts`): both logins, no key. */
const operatorSchema = z
  .object({ ...commonShape, EVENTS_RELAY_DATABASE_URL: databaseUrl, DATABASE_URL: databaseUrl })
  .superRefine((env, context) => {
    checkCommon(env, context);
    checkLogin(env, 'EVENTS_RELAY_DATABASE_URL', env.EVENTS_RELAY_DATABASE_URL, context);
    checkLogin(env, 'DATABASE_URL', env.DATABASE_URL, context);
  });

/** `keyId:base64,keyId:base64`. The issue never echoes an entry. */
const verifyKeys = requiredText.transform((value, context) => {
  const entries = value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .map((entry) => {
      const [keyId = '', publicKey = '', ...rest] = entry.split(':');
      return rest.length === 0 && keyId !== '' && publicKey !== ''
        ? { keyId, publicKey }
        : undefined;
    });
  const parsed = entries.filter((entry) => entry !== undefined);
  if (parsed.length === 0 || parsed.length !== entries.length) {
    context.addIssue({ code: 'custom', message: 'must be a list of keyId:base64PublicKey' });
    return z.NEVER;
  }
  if (new Set(parsed.map((entry) => entry.keyId)).size !== parsed.length) {
    // One of the two would silently win.
    context.addIssue({ code: 'custom', message: 'must name each key id only once' });
    return z.NEVER;
  }
  return parsed;
});

/** Variables that belong to the relay alone (ADR-0013 D3, T-35). */
const RELAY_ONLY = ['EVENTS_SIGNING_PRIVATE_KEY', 'EVENTS_RELAY_DATABASE_URL'] as const;

const workerShape = {
  ...commonShape,
  EVENTS_WORKER_HEALTH_PORT: integerVariable(0, 65535).default(3002),
  DATABASE_URL: databaseUrl,
  EVENTS_VERIFY_PUBLIC_KEYS: verifyKeys,
  ...workerStorageEnvShape,
  ...workerRendererEnvShape,
  /** The API's setting of the same name: what the document jobs may read into memory. */
  DRAWING_CONVERSION_ENABLED: z.enum(['true', 'false']).default('false'),
  /** The interpreter that has `cad-converter/requirements.txt` installed. */
  DRAWING_CONVERTER_PYTHON: z.string().startsWith('/').default('/opt/pm-cad/bin/python'),
  /** Scanned pages of uploaded files are read for search, on this server, in Arabic and English. */
  DOCUMENT_OCR_ENABLED: z.enum(['true', 'false']).default('false'),
  TESSERACT_PATH: z.string().startsWith('/').default('/usr/bin/tesseract'),
  ATTACHMENT_MAX_SIZE_BYTES: integerVariable(1, CLAMAV_MAX_SCAN_BYTES).default(104_857_600),
  /** The API's scanner settings: the worker scans again what waits. */
  ...scannerEnvShape,
  ...workflowTimerEnvShape,
  ...auditEnvShape,
  ...contactSealingEnvShape,
  ...mailServerEnvShape,
  ...notificationMailEnvShape,
};

type CommonEnv = z.infer<z.ZodObject<typeof commonShape>>;

function checkCommon(env: CommonEnv, context: z.core.$RefinementCtx): void {
  // The migration owner's login belongs to the pre-deploy migration only.
  refuseLogin(env, 'DATABASE_MIGRATION_URL', env.DATABASE_MIGRATION_URL, context);
  checkTelemetryEnv(env, effectiveProfile(env), context);
  checkProductionProfile(env, context);
  checkInstallationEnv(env, effectiveProfile(env), context);
  if (effectiveProfile(env) === 'production') {
    checkUrlPassword('VALKEY_URL', env.VALKEY_URL, context);
    checkValkeyTransport(
      { variable: 'VALKEY_URL', url: env.VALKEY_URL, allowPlaintext: env.VALKEY_ALLOW_PLAINTEXT },
      'VALKEY_ALLOW_PLAINTEXT',
      context,
    );
    checkCertificateVerification(env, context);
  }
}

/** The part of a process environment that decides how strictly a login is checked. */
type ProfileEnv = Pick<CommonEnv, 'NODE_ENV' | 'DEPLOYMENT_PROFILE' | 'DATABASE_ALLOW_PLAINTEXT'>;

const isStrict = (env: ProfileEnv): boolean =>
  env.NODE_ENV === 'production' || effectiveProfile(env) !== 'local';

function checkLogin(
  env: ProfileEnv,
  variable: string,
  url: string,
  context: z.core.$RefinementCtx,
): void {
  // Also runs when a field failed its own check, so the URL may be unreadable.
  if (isStrict(env) && URL.canParse(url)) {
    checkProductionConnection(variable, new URL(url), context);
  }
  if (effectiveProfile(env) === 'production') {
    checkUrlPassword(variable, url, context);
    checkDatabaseTransport(
      { variable, url, allowPlaintext: env.DATABASE_ALLOW_PLAINTEXT },
      context,
    );
  }
}

/** As in the API: outside the local profile a process is handed only the logins it uses. */
function refuseLogin(
  env: CommonEnv,
  variable: string,
  value: string | undefined,
  context: z.core.$RefinementCtx,
): void {
  if (isStrict(env) && value !== undefined) {
    context.addIssue({
      code: 'custom',
      path: [variable],
      message: 'is a login this process must not have; remove it from its environment',
    });
  }
}

const relaySchema = z.object(relayShape).superRefine((env, context) => {
  checkCommon(env, context);
  refuseLogin(env, 'DATABASE_URL', env.DATABASE_URL, context);
  refuseLogin(env, 'WORKFLOW_TIMER_DATABASE_URL', env.WORKFLOW_TIMER_DATABASE_URL, context);
  refuseLogin(env, 'AUDIT_VERIFY_DATABASE_URL', env.AUDIT_VERIFY_DATABASE_URL, context);
  checkLogin(env, 'EVENTS_RELAY_DATABASE_URL', env.EVENTS_RELAY_DATABASE_URL, context);
  checkRelayLease(env, context);
});

const workerSchema = z.object(workerShape).superRefine((env, context) => {
  checkCommon(env, context);
  checkLogin(env, 'DATABASE_URL', env.DATABASE_URL, context);
  checkWorkerStorage(
    env,
    {
      strict: isStrict(env),
      production: effectiveProfile(env) === 'production',
      // The virus scan reads files with the same identity as the document jobs.
      documentsOff:
        env.MODULES_DISABLED.includes('document-control') &&
        effectiveScanner(env, effectiveProfile(env)) !== 'clamav',
      scans: effectiveScanner(env, effectiveProfile(env)) === 'clamav',
      anchorsOn: anchorsConfigured(env),
    },
    context,
  );
  checkWorkerRenderer(
    env,
    { strict: isStrict(env), production: effectiveProfile(env) === 'production' },
    context,
  );
  checkAudit(
    env,
    { strict: isStrict(env), production: effectiveProfile(env) === 'production' },
    context,
  );
  if (env.AUDIT_VERIFY_DATABASE_URL !== undefined) {
    checkLogin(env, 'AUDIT_VERIFY_DATABASE_URL', env.AUDIT_VERIFY_DATABASE_URL, context);
  }
  checkScannerEnv(env, effectiveProfile(env), context);
  checkWorkflowTimers(env, isStrict(env), context);
  if (env.WORKFLOW_TIMERS === 'on' && env.WORKFLOW_TIMER_DATABASE_URL !== undefined) {
    checkLogin(env, 'WORKFLOW_TIMER_DATABASE_URL', env.WORKFLOW_TIMER_DATABASE_URL, context);
  }
});

export interface ProcessConfig extends InstallationIdentity {
  readonly nodeEnv: CommonEnv['NODE_ENV'];
  readonly isProduction: boolean;
  readonly deploymentProfile: DeploymentProfile;
  readonly logLevel: CommonEnv['LOG_LEVEL'];
  readonly telemetry: ReturnType<typeof toTelemetryConfig>;
  /** The same setting the API reads: a process must not do an off module's work. */
  readonly moduleSwitches: ModuleSwitches;
  readonly host: string;
  readonly healthPort: number;
  readonly valkeyUrl: string;
  readonly readinessTimeoutMs: number;
  readonly shutdownTimeoutMs: number;
  readonly valkeyPolicyCheckIntervalMs: number;
  readonly database: {
    readonly url: string;
    readonly poolMax: number;
    readonly connectTimeoutMs: number;
    readonly statementTimeoutMs: number;
  };
}

export interface RelayConfig extends ProcessConfig {
  readonly serviceName: 'relay';
  readonly signing: { readonly keyId: string; readonly privateKey: string };
  readonly outboxRetentionDays: number;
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
}

export interface WorkerConfig extends ProcessConfig {
  readonly serviceName: 'worker';
  readonly verifyKeys: readonly { readonly keyId: string; readonly publicKey: string }[];
  /** For the storage jobs; `null` when none is configured. */
  readonly storage: ObjectStorageConfig | null;
  /** For the document jobs; `null` when their module is off, or locally with none set. */
  readonly documentStorage: ObjectStorageConfig | null;
  /** The render instance of the document jobs; `null` when none is set. */
  readonly renderer: RendererConnection | null;
  /** The largest upload there can be. */
  readonly maxUploadBytes: number;
  /** The interpreter of the drawing converter; `null` while drawings are not converted. */
  readonly drawingConverterPython: string | null;
  /** The program that reads scanned pages; `null` while scans are not read. */
  readonly tesseractPath: string | null;
  readonly scan: ScanConfig;
  readonly orphanSweep: SweepMode;
  readonly workflowTimers: WorkflowTimerConfig;
  /** Opens the addresses of contacts; `null` when no key is set. */
  readonly contactSealing: ContactSealingConfig | null;
  /** The mail server of the sends; `null`: sending is off. */
  readonly mail: MailServerConfig | null;
  /** Half-set mail settings, for the readiness of the worker; `null`: none. */
  readonly mailProblem: MailProblem | null;
  /** Notifications by mail; `null`: off. */
  readonly notificationMail: NotificationMailConfig | null;
  /** The `pm_auditor` login; `null` only in the `local` profile, which then verifies nothing. */
  readonly auditDatabaseUrl: string | null;
  /** `null` while no anchor bucket is set. */
  readonly anchorStorage: ObjectStorageConfig | null;
  /** Set only with `--with-relay` (demo). */
  readonly relay: RelayConfig | null;
}

function parse<Output>(schema: z.ZodType<Output>, environment: Environment): Output {
  const result = schema.safeParse(environment);
  if (result.success) {
    return result.data;
  }
  throw new ConfigValidationError(
    result.error.issues.map((issue) => {
      const variable = issue.path.map(String).join('.') || '(environment)';
      const isMissing = environment[variable] === undefined && issue.code !== 'custom';
      return { variable, problem: isMissing ? 'is required but not set' : issue.message };
    }),
  );
}

function toProcess(
  environment: Environment,
  env: CommonEnv,
  url: string,
  healthPort: number,
): ProcessConfig {
  const profile = effectiveProfile(env);
  const folderSlug = readingClientFolder(environment, loadClientSettings).client?.slug;
  return {
    ...installationFor(env, profile, folderSlug),
    nodeEnv: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    deploymentProfile: profile,
    logLevel: env.LOG_LEVEL,
    telemetry: toTelemetryConfig(env, profile),
    moduleSwitches: processModuleSwitches(environment, env.MODULES_DISABLED, env.MODULES_ENABLED),
    host: env.HOST,
    healthPort,
    valkeyUrl: env.VALKEY_URL,
    readinessTimeoutMs: env.READINESS_TIMEOUT_MS,
    shutdownTimeoutMs: env.SHUTDOWN_TIMEOUT_MS,
    valkeyPolicyCheckIntervalMs: env.EVENTS_VALKEY_POLICY_CHECK_INTERVAL_MS,
    database: {
      url,
      poolMax: env.DATABASE_POOL_MAX,
      connectTimeoutMs: env.DATABASE_CONNECT_TIMEOUT_MS,
      statementTimeoutMs: env.DATABASE_STATEMENT_TIMEOUT_MS,
    },
  };
}

export interface OperatorConfig extends ProcessConfig {
  /** The `pm_relay` login; `database` holds the application's. */
  readonly relayDatabaseUrl: string;
}

export function loadOperatorConfig(environment: Environment): OperatorConfig {
  const env = parse(operatorSchema, environment);
  return {
    ...toProcess(environment, env, env.DATABASE_URL, 0),
    relayDatabaseUrl: env.EVENTS_RELAY_DATABASE_URL,
  };
}

export function loadOperatorConfigFromProcess(): OperatorConfig {
  registerSensitiveEnvironment(process.env);
  return loadOperatorConfig(process.env);
}

export function loadRelayConfig(environment: Environment): RelayConfig {
  const env = parse(relaySchema, environment);
  return {
    ...toProcess(environment, env, env.EVENTS_RELAY_DATABASE_URL, env.EVENTS_RELAY_HEALTH_PORT),
    serviceName: 'relay',
    signing: { keyId: env.EVENTS_SIGNING_KEY_ID, privateKey: env.EVENTS_SIGNING_PRIVATE_KEY },
    outboxRetentionDays: env.EVENTS_OUTBOX_RETENTION_DAYS,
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
  };
}

/** Refuses relay secrets in a worker, and `--with-relay` outside the demo profile. */
function checkRelayBoundary(environment: Environment, withRelay: boolean): void {
  if (withRelay) {
    if (environment['DEPLOYMENT_PROFILE'] !== 'demo') {
      throw new ConfigValidationError([
        {
          variable: 'DEPLOYMENT_PROFILE',
          problem: '--with-relay is accepted only in the demo profile; run the relay on its own',
        },
      ]);
    }
    return;
  }
  const held = RELAY_ONLY.filter((name) => blankToUndefined(environment[name]) !== undefined);
  if (held.length > 0) {
    throw new ConfigValidationError(
      held.map((variable) => ({
        variable,
        problem: 'belongs to the relay process alone; remove it from the worker',
      })),
    );
  }
}

export function loadWorkerConfig(
  environment: Environment,
  { withRelay }: { readonly withRelay: boolean },
): WorkerConfig {
  checkRelayBoundary(environment, withRelay);
  const env = parse(workerSchema, environment);
  const serverProblem = mailServerProblem(env);
  const mailServer = serverProblem === null ? toMailServer(env) : null;
  const notificationMail = toNotificationMail(env, mailServer !== null);
  const mailProblem = serverProblem ?? notificationMail.problem;
  const base = toProcess(environment, env, env.DATABASE_URL, env.EVENTS_WORKER_HEALTH_PORT);
  return {
    ...base,
    serviceName: 'worker',
    verifyKeys: env.EVENTS_VERIFY_PUBLIC_KEYS,
    storage: toWorkerStorage(env),
    documentStorage: toDocumentStorage(env, {
      strict: isStrict(env),
      production: effectiveProfile(env) === 'production',
      // The virus scan reads files with this identity too.
      enabled:
        base.moduleSwitches.isEnabled('document-control') ||
        effectiveScanner(env, effectiveProfile(env)) === 'clamav',
    }),
    renderer: assertRendererSet(toWorkerRenderer(env), {
      production: effectiveProfile(env) === 'production',
      documentsOn: base.moduleSwitches.isEnabled('document-control'),
    }),
    scan: toScanConfig(env, effectiveProfile(env)),
    orphanSweep: env.ATTACHMENT_ORPHAN_SWEEP,
    maxUploadBytes: env.ATTACHMENT_MAX_SIZE_BYTES,
    drawingConverterPython:
      env.DRAWING_CONVERSION_ENABLED === 'true' ? env.DRAWING_CONVERTER_PYTHON : null,
    tesseractPath: env.DOCUMENT_OCR_ENABLED === 'true' ? env.TESSERACT_PATH : null,
    workflowTimers: toWorkflowTimers(env),
    contactSealing: toContactSealing(env),
    mail: mailServer,
    mailProblem,
    notificationMail: notificationMail.config,
    auditDatabaseUrl: env.AUDIT_VERIFY_DATABASE_URL ?? null,
    anchorStorage: toAnchorStorage(env),
    // One demo process holds every login: the relay's loader must not see the worker's.
    relay: withRelay
      ? loadRelayConfig({
          ...environment,
          DATABASE_URL: undefined,
          WORKFLOW_TIMER_DATABASE_URL: undefined,
          AUDIT_VERIFY_DATABASE_URL: undefined,
        })
      : null,
  };
}

const sweeperSchema = z
  .object({
    NODE_ENV: commonShape.NODE_ENV,
    DEPLOYMENT_PROFILE: commonShape.DEPLOYMENT_PROFILE,
    LOG_LEVEL: commonShape.LOG_LEVEL,
    ...installationEnvShape,
    ...databaseTransportEnvShape,
    ...certificateCheckEnvShape,
    DATABASE_CONNECT_TIMEOUT_MS: commonShape.DATABASE_CONNECT_TIMEOUT_MS,
    DATABASE_STATEMENT_TIMEOUT_MS: commonShape.DATABASE_STATEMENT_TIMEOUT_MS,
    /** Connection of the sweeper's own database role (`pm_attachment_sweeper`). */
    ATTACHMENT_SWEEPER_DATABASE_URL: databaseUrl,
    ATTACHMENT_SWEEPER_BATCH_SIZE: integerVariable(1, 1_000).default(100),
    /** An upload never confirmed after this long is abandoned (ADR-0007 slice 2). */
    ATTACHMENT_PENDING_MAX_AGE_SECONDS: integerVariable(600, 2_592_000).default(86_400),
    /** The orphan sweep of shared records' objects, with the worker's storage identity. */
    ...workerStorageEnvShape,
  })
  .superRefine((env, context) => {
    checkProductionProfile(env, context);
    checkInstallationEnv(env, effectiveProfile(env), context);
    if (effectiveProfile(env) === 'production') {
      checkCertificateVerification(env, context);
    }
    checkLogin(
      env,
      'ATTACHMENT_SWEEPER_DATABASE_URL',
      env.ATTACHMENT_SWEEPER_DATABASE_URL,
      context,
    );
    // Without any storage setting the sweeper only closes rows. With some, or told to delete, it
    // is checked like the worker's: a half-configured store must not pass as "no store".
    const names = [env.S3_BUCKET, env.S3_ACCESS_KEY_ID, env.S3_SECRET_ACCESS_KEY, env.S3_ENDPOINT];
    if (env.ATTACHMENT_ORPHAN_SWEEP === 'delete' || names.some((value) => value !== undefined)) {
      const production = effectiveProfile(env) === 'production';
      checkWorkerStorage(
        env,
        { strict: isStrict(env), production, documentsOff: true, anchorsOn: false, scans: false },
        context,
      );
    }
  });

/**
 * The attachment sweeper asks for its own login and, unless the orphan sweep is off, the storage
 * identity that may list and delete. No API database.
 */
export interface SweeperConfig extends InstallationIdentity {
  readonly logLevel: CommonEnv['LOG_LEVEL'];
  readonly database: {
    readonly url: string;
    readonly connectTimeoutMs: number;
    readonly statementTimeoutMs: number;
  };
  readonly pendingMaxAgeSeconds: number;
  readonly batchSize: number;
  readonly orphanSweep: SweepMode;
  /** Null when none is configured: then no object is looked at. */
  readonly storage: ObjectStorageConfig | null;
}

export function loadSweeperConfig(environment: Environment): SweeperConfig {
  const env = parse(sweeperSchema, environment);
  const folderSlug = readingClientFolder(environment, loadClientSettings).client?.slug;
  return {
    ...installationFor(env, effectiveProfile(env), folderSlug),
    logLevel: env.LOG_LEVEL,
    database: {
      url: env.ATTACHMENT_SWEEPER_DATABASE_URL,
      connectTimeoutMs: env.DATABASE_CONNECT_TIMEOUT_MS,
      statementTimeoutMs: env.DATABASE_STATEMENT_TIMEOUT_MS,
    },
    pendingMaxAgeSeconds: env.ATTACHMENT_PENDING_MAX_AGE_SECONDS,
    batchSize: env.ATTACHMENT_SWEEPER_BATCH_SIZE,
    orphanSweep: env.ATTACHMENT_ORPHAN_SWEEP,
    storage: toWorkerStorage(env),
  };
}

const auditVerifySchema = z
  .object({
    NODE_ENV: commonShape.NODE_ENV,
    DEPLOYMENT_PROFILE: commonShape.DEPLOYMENT_PROFILE,
    ...databaseTransportEnvShape,
    ...certificateCheckEnvShape,
    DATABASE_CONNECT_TIMEOUT_MS: commonShape.DATABASE_CONNECT_TIMEOUT_MS,
    DATABASE_STATEMENT_TIMEOUT_MS: commonShape.DATABASE_STATEMENT_TIMEOUT_MS,
    ...workerStorageEnvShape,
    ...auditEnvShape,
    AUDIT_VERIFY_DATABASE_URL: databaseUrl,
  })
  .superRefine((env, context) => {
    checkProductionProfile(env, context);
    if (effectiveProfile(env) === 'production') {
      checkCertificateVerification(env, context);
    }
    checkAudit(
      env,
      { strict: isStrict(env), production: effectiveProfile(env) === 'production' },
      context,
    );
    checkLogin(env, 'AUDIT_VERIFY_DATABASE_URL', env.AUDIT_VERIFY_DATABASE_URL, context);
  });

/** What `audit:verify` asks for: the read-only audit login, and the anchor bucket if there is one. */
export interface AuditVerifyConfig {
  readonly database: SweeperConfig['database'];
  readonly anchorStorage: ObjectStorageConfig | null;
}

export function loadAuditVerifyConfig(environment: Environment): AuditVerifyConfig {
  const env = parse(auditVerifySchema, environment);
  return {
    database: {
      url: env.AUDIT_VERIFY_DATABASE_URL,
      connectTimeoutMs: env.DATABASE_CONNECT_TIMEOUT_MS,
      statementTimeoutMs: env.DATABASE_STATEMENT_TIMEOUT_MS,
    },
    anchorStorage: toAnchorStorage(env),
  };
}

export function loadAuditVerifyConfigFromProcess(): AuditVerifyConfig {
  registerSensitiveEnvironment(process.env);
  return loadAuditVerifyConfig(process.env);
}

export function loadSweeperConfigFromProcess(): SweeperConfig {
  registerSensitiveEnvironment(process.env);
  return loadSweeperConfig(process.env);
}

export function loadRelayConfigFromProcess(): RelayConfig {
  registerSensitiveEnvironment(process.env);
  return loadRelayConfig(process.env);
}

export function loadWorkerConfigFromProcess(options: {
  readonly withRelay: boolean;
}): WorkerConfig {
  registerSensitiveEnvironment(process.env);
  return loadWorkerConfig(process.env, options);
}
