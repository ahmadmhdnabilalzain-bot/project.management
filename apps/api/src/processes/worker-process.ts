import { fileURLToPath } from 'node:url';
import { FONT_DIRECTORY } from '@pm/doc-templates';
import { observePool } from '../platform/telemetry/metrics/db-pool-metrics.js';
import { watchAnchorStore } from '../platform/audit/anchor-readiness.js';
import { S3AuditAnchorStore } from '../platform/audit/s3-audit-anchor-store.js';
import type { WorkerConfig } from '../config/process-config.js';
import { scannerFor } from '../modules/attachments/scan/create-virus-scanner.js';
import { consumersThisServerCanRun } from '../platform/documents/jobs/held-without-confinement.js';
import { createPageRecognizer, recognitionProblem } from '../platform/documents/ocr/index.js';
import { createDxfConverter } from '../platform/documents/cad/dxf-converter.js';
import type { DeferredDocumentJobs } from '../platform/documents/jobs/deferred-document-jobs.js';
import { observeOldestDueTimer } from '../modules/platform/workflow/timer-backlog-gauge.js';
import { DueTimerFinder } from '../modules/platform/workflow/timer-sweeper.js';
import { type BuildWorkflowRegistry, workflowRegistry } from '../modules/workflow-registrations.js';
import { createPool } from '../platform/database/create-pool.js';
import { Database } from '../platform/database/database.js';
import { assertRestrictedRuntimeRole } from '../platform/database/runtime-role.js';
import { systemClock } from '../platform/events/clock.js';
import {
  bullmqWorkerFactory,
  ConsumerWorkers,
} from '../platform/events/consumers/consumer-workers.js';
import {
  type ConsumerDefinition,
  assertBindable,
  assertNoWorkForDisabledModules,
  createConsumerRegistry,
} from '../platform/events/consumers/define-consumer.js';
import { assertPoolFits } from '../platform/events/consumers/pool-fit.js';
import { createOtelEventMetrics } from '../platform/events/observability/otel-metrics.js';
import { BullmqEventTransport } from '../platform/events/relay/publisher.js';
import { assertValkeyPolicy } from '../platform/events/relay/valkey.js';
import { StaticVerifyKeys } from '../platform/events/static-key-port.js';
import type {
  AuditResources,
  JobDefinition,
  ScanResources,
  TimerResources,
} from '../platform/jobs/define-job.js';
import { JobScheduler } from '../platform/jobs/job-scheduler.js';
import { planJobs } from '../platform/jobs/plan-jobs.js';
import { REGISTERED_JOBS } from '../platform/jobs/registered-jobs.js';
import { ContactAddresses } from '../modules/document-control/sends/contact-address.js';
import type { DeferredMail } from '../modules/document-control/sends/send.consumer.js';
import { smtpTransport } from '../platform/email/smtp-transport.js';
import { keycloakMailDirectory } from '../modules/platform/notifications/mail/keycloak-mail-directory.js';
import type { DeferredNotificationMail } from '../modules/platform/notifications/mail/mail-settings.js';
import { GotenbergRenderer } from '../platform/documents/renderer/index.js';
import { S3ObjectStorage } from '../platform/storage/index.js';
import { isSingleTenantProfile } from '../platform/installation/index.js';
import { type HealthProbes, startHealthServer } from './health-server.js';
import {
  connectValkey,
  createProcessLogger,
  releaseAll,
  type RunningProcess,
} from './process-runtime.js';

/** Waits for both, also when one fails: neither may be left running behind a released resource. */
async function both(first: Promise<unknown>, second: Promise<unknown>): Promise<void> {
  const failed = (await Promise.allSettled([first, second])).find(
    (result) => result.status === 'rejected',
  );
  if (failed !== undefined) {
    throw failed.reason;
  }
}

/** One page of the chain is read at a time. */
const AUDIT_POOL_MAX = 2;
/** The timer job lists with one connection and needs a second only while a failure is counted. */
const TIMER_POOL_MAX = 2;

export interface RunningWorker extends RunningProcess {
  /** Turns readiness off ahead of the stop, when something else has to stop first. */
  drain(): void;
}

/**
 * The scanner reads with the document identity, which may only read and write copies, and a refused
 * file is removed with the sweep's, which may only list and delete. No new identity.
 */
function scanResources(config: WorkerConfig): ScanResources | undefined {
  if (config.scan.engine === 'none' || config.documentStorage === null) {
    return undefined;
  }
  const reader = new S3ObjectStorage(config.documentStorage);
  const remover = config.storage === null ? reader : new S3ObjectStorage(config.storage);
  return {
    scanner: scannerFor(config.scan, reader, config.maxUploadBytes),
    storage: remover,
    maxAttempts: config.scan.maxAttempts,
    drawingConversion: config.drawingConverterPython !== null,
  };
}

export async function startWorkerProcess(
  config: WorkerConfig,
  consumers: readonly ConsumerDefinition[],
  {
    companion = { isAlive: () => true, checks: {} },
    jobDefinitions = REGISTERED_JOBS,
    buildWorkflowRegistry = workflowRegistry,
    database: deferred,
    documents,
    mail,
    notificationMail,
    confinement,
  }: {
    /** The relay of `--with-relay`, whose health this process's routes report too. */
    readonly companion?: HealthProbes;
    readonly jobDefinitions?: readonly JobDefinition[];
    /** Tests only register a record module of their own. */
    readonly buildWorkflowRegistry?: BuildWorkflowRegistry;
    /** Receives this process's database, for consumers built before it existed. */
    readonly database?: { bind(database: Database): void };
    /** Receives the document jobs' storage, when this process has an identity for it. */
    readonly documents?: DeferredDocumentJobs;
    /** Receives the mail server and the sealing key, when this process has both. */
    readonly mail?: DeferredMail;
    /** Bound only when notification mail is switched on. */
    readonly notificationMail?: DeferredNotificationMail;
    /** Tests only say what this server can confine. */
    readonly confinement?: () => Promise<string | null>;
  } = {},
): Promise<RunningWorker> {
  assertNoWorkForDisabledModules(consumers, config.moduleSwitches);
  assertPoolFits(consumers, config.database.poolMax);
  assertBindable(consumers, deferred);
  const logger = createProcessLogger(config, 'worker');
  const keys = new StaticVerifyKeys(config.verifyKeys);
  const pool = createPool(config.database, (error) => {
    logger.error({ err: error }, 'database connection error');
  });
  observePool(pool, 'worker');
  const database = new Database(pool, config.database.statementTimeoutMs, { logger });
  deferred?.bind(database);
  if (config.documentStorage !== null) {
    documents?.bind(new S3ObjectStorage(config.documentStorage), config.maxUploadBytes);
  }
  if (config.drawingConverterPython !== null) {
    documents?.bindConverter(
      createDxfConverter({
        pythonPath: config.drawingConverterPython,
        fontDirectory: fileURLToPath(FONT_DIRECTORY),
      }),
    );
  }
  if (config.tesseractPath !== null) {
    // Enabled and not there is a broken installation: the worker does not start without saying so.
    const problem = await recognitionProblem(config.tesseractPath);
    if (problem !== null) throw new Error(problem);
    documents?.bindRecognizer(createPageRecognizer({ tesseractPath: config.tesseractPath }));
  }
  if (config.renderer !== null) {
    documents?.bindRenderer(new GotenbergRenderer({ ...config.renderer, logger }));
  } else if (documents !== undefined && config.moduleSwitches.isEnabled('document-control')) {
    logger.warn(
      { code: 'RENDERER_NOT_CONFIGURED' },
      'No renderer is set: documents are not made and their jobs stay queued',
    );
  }
  if (config.mail !== null && config.contactSealing !== null) {
    mail?.bind({
      transport: smtpTransport(config.mail),
      addresses: new ContactAddresses(config.contactSealing),
    });
  }
  if (config.mail !== null && config.notificationMail !== null) {
    const { appUrl, issuer, directory } = config.notificationMail;
    notificationMail?.bind({
      transport: smtpTransport(config.mail),
      directory: keycloakMailDirectory(directory),
      appUrl,
      issuer,
    });
  }
  const { mailProblem } = config;
  if (mailProblem !== null) {
    logger.error(
      { code: 'MAIL_HALF_SET', variable: mailProblem.variable },
      `Mail is half set: ${mailProblem.variable} ${mailProblem.problem}`,
    );
  }
  // BullMQ workers block on Valkey and require unlimited retries; probes use their own connection.
  const queues = connectValkey(config.valkeyUrl, { maxRetriesPerRequest: null }, logger);
  const probe = connectValkey(config.valkeyUrl, { maxRetriesPerRequest: 1 }, logger);
  const inspector = new BullmqEventTransport(probe, logger);
  const runnable = await consumersThisServerCanRun(consumers, logger, confinement);
  const workers = new ConsumerWorkers(createConsumerRegistry(runnable.consumers), {
    runtime: { database, keys, clock: systemClock, logger, metrics: createOtelEventMetrics() },
    workerFactory: bullmqWorkerFactory(queues),
    inspector,
    logger,
  });
  const { mode, databaseUrl, deemedWithheldBefore } = config.workflowTimers;
  // Built before anything connects with the login, so a missing record module stops the start.
  const registry =
    databaseUrl === null ? null : buildWorkflowRegistry(config.moduleSwitches, database, logger);
  const timerPool =
    databaseUrl === null
      ? null
      : createPool({ ...config.database, url: databaseUrl, poolMax: TIMER_POOL_MAX }, (error) => {
          logger.error({ err: error }, 'timer database connection error');
        });
  if (timerPool !== null && registry !== null) {
    observePool(timerPool, 'timer');
    const finder = new DueTimerFinder(timerPool, registry.switchedOffRecordTypes());
    observeOldestDueTimer(finder, () => timerPool.ending, logger);
  }
  const timers: TimerResources =
    timerPool === null || registry === null
      ? {
          unavailable:
            mode === 'off' ? 'WORKFLOW_TIMERS is off' : 'WORKFLOW_TIMER_DATABASE_URL is not set',
        }
      : { pool: timerPool, registry, ...(deemedWithheldBefore && { deemedWithheldBefore }) };
  const { auditDatabaseUrl, anchorStorage } = config;
  const auditPool =
    auditDatabaseUrl === null
      ? null
      : createPool(
          { ...config.database, url: auditDatabaseUrl, poolMax: AUDIT_POOL_MAX },
          (error) => {
            logger.error({ err: error }, 'audit database connection error');
          },
        );
  if (auditPool !== null) {
    observePool(auditPool, 'audit');
  }
  const anchorStore = anchorStorage === null ? null : new S3AuditAnchorStore(anchorStorage);
  const { anchors, status: anchorStatus } = await watchAnchorStore(anchorStore, logger);
  const audit: AuditResources =
    auditPool === null
      ? { unavailable: 'AUDIT_VERIFY_DATABASE_URL is not set' }
      : { database: new Database(auditPool, config.database.statementTimeoutMs), anchors };
  const scan = scanResources(config);
  const jobs = planJobs(
    jobDefinitions,
    config.moduleSwitches,
    {
      database,
      ...(scan && { scan }),
      storage: config.storage === null ? null : new S3ObjectStorage(config.storage),
      orphanSweep: config.orphanSweep,
      logger,
    },
    timers,
    audit,
  );
  const scheduler = new JobScheduler({
    jobs,
    workerConnection: queues,
    commandConnection: probe,
    logger,
  });
  const releaseResources = [
    // Active jobs finish first, then what they use is released. Both stop taking work at once.
    ['consumers and recurring jobs', () => both(workers.close(), scheduler.close())],
    [
      'valkey',
      () => {
        queues.disconnect();
      },
    ],
    [
      'probe',
      () => {
        probe.disconnect();
      },
    ],
    ['database', () => database.onApplicationShutdown()],
    ['timer database', () => timerPool?.end()],
    ['audit database', () => auditPool?.end()],
    [
      'audit anchor store',
      () => {
        anchorStore?.close();
      },
    ],
  ] as const;

  const installation = isSingleTenantProfile(config.deploymentProfile)
    ? database.installation
    : null;
  const installationCheck = installation?.check ?? null;
  const installationDetails = installation && {
    installation: () => (installation.status() === 'down' ? 'down' : 'up'),
  };

  const assertTimerLogin =
    timerPool === null ? null : () => assertRestrictedRuntimeRole(timerPool, 'timer');

  const assertAuditLogin =
    auditPool === null ? null : () => assertRestrictedRuntimeRole(auditPool, 'audit');
  try {
    await database.assertRestrictedRuntimeRole();
    await assertTimerLogin?.();
    await assertAuditLogin?.();
    await installationCheck?.();
    await workers.start();
    scheduler.start();
  } catch (error) {
    await releaseAll(releaseResources, logger);
    throw error;
  }

  const health = await startHealthServer({
    host: config.host,
    port: config.healthPort,
    timeoutMs: config.readinessTimeoutMs,
    isAlive: companion.isAlive,
    details: { ...installationDetails, auditAnchor: anchorStatus },
    checks: {
      ...companion.checks,
      ...(runnable.check && { confinement: runnable.check }),
      database: () => database.assertRestrictedRuntimeRole(),
      ...(assertTimerLogin && { timerDatabase: assertTimerLogin }),
      ...(assertAuditLogin && { auditDatabase: assertAuditLogin }),
      ...(mailProblem !== null && {
        mail: () => Promise.reject(new Error(`${mailProblem.variable} ${mailProblem.problem}`)),
      }),
      valkey: async () => {
        assertValkeyPolicy(await inspector.memoryReport());
      },
    },
  });
  logger.info(
    {
      deploymentProfile: config.deploymentProfile,
      consumers: consumers.length,
      jobs: jobs.map((job) => job.name),
      modulesDisabled: config.moduleSwitches.disabled,
    },
    'worker started',
  );
  if (consumers.length === 0) {
    logger.info('no consumer is registered: this worker runs none');
  }

  return {
    healthPort: health.port,
    installationCheck,
    drain: () => {
      health.drain();
    },
    stop: () => {
      health.drain();
      return releaseAll([...releaseResources, ['health', () => health.close()]], logger);
    },
  };
}
