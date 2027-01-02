/** The body of every background entrypoint: check, start, then wait for SIGTERM. */
import type { ModuleSwitches } from '@pm/contracts';
import {
  type DeferredDocumentJobs,
  deferredDocumentJobs,
} from '../platform/documents/jobs/deferred-document-jobs.js';
import { type DeferredDatabase, deferredDatabase } from '../platform/database/deferred-database.js';
import type { ProcessConfig, WorkerConfig } from '../config/process-config.js';
import type { ConsumerDefinition } from '../platform/events/consumers/define-consumer.js';
import type { EventLogger } from '../platform/events/observability/ports.js';
import { watchInstallation } from '../platform/installation/index.js';
import { reportStartupFailure } from '../platform/logging/startup-failure.js';
import { assertTelemetryRegistered, shutdownTelemetry } from '../platform/telemetry/index.js';
import { readInstallationFromProcess } from '../config/client-folder-config.js';
import {
  loadRelayConfigFromProcess,
  loadWorkerConfigFromProcess,
} from '../config/process-config.js';
import {
  createProcessLogger,
  failOnUnhandledErrors,
  type RunningProcess,
  stopOnSignals,
} from './process-runtime.js';
import { startRelayProcess } from './relay-process.js';
import { startWorkerProcess } from './worker-process.js';
import {
  type DeferredMail,
  deferredMail,
} from '../modules/document-control/sends/send.consumer.js';
import {
  type DeferredNotificationMail,
  deferredNotificationMail,
} from '../modules/platform/notifications/mail/mail-settings.js';

/** The consumers log through the process's logger, which exists once the configuration is read. */
export type BuildConsumers = (
  logger: EventLogger,
  switches: ModuleSwitches,
  /** Bound by the worker once its pool exists. The relay builds definitions and runs none. */
  database: DeferredDatabase,
  /** Bound by the worker too, when it has a storage identity for them. */
  documents: DeferredDocumentJobs,
  /** Bound by the worker when it has a mail server; unbound, a send fails and says so. */
  mail?: DeferredMail,
  /** Bound by the worker when notification mail is on; unbound, none is planned. */
  notificationMail?: DeferredNotificationMail,
) => readonly ConsumerDefinition[];

const WITH_RELAY_FLAG = '--with-relay';

export interface RunOptions {
  /** Tests only shorten it; the entry points leave the default. */
  readonly installationCheckIntervalMs?: number;
}

function run(
  service: 'relay' | 'worker',
  start: () => Promise<[ProcessConfig, RunningProcess]>,
  { installationCheckIntervalMs }: RunOptions,
) {
  // Usable before the configuration is read, for a crash outside the startup chain.
  failOnUnhandledErrors(
    createProcessLogger({ logLevel: 'info', ...readInstallationFromProcess() }, service),
  );
  start()
    .then(([config, running]) => {
      const logger = createProcessLogger(config, service);
      const stopAsFailed = stopOnSignals(running, {
        timeoutMs: config.shutdownTimeoutMs,
        logger,
      });
      if (running.installationCheck !== null) {
        watchInstallation({
          check: running.installationCheck,
          logger,
          ...(installationCheckIntervalMs === undefined
            ? {}
            : { intervalMs: installationCheckIntervalMs }),
          onRefused: () => {
            stopAsFailed('INSTALLATION_REFUSED');
          },
        });
      }
    })
    .catch((error: unknown) => {
      reportStartupFailure(service, error);
      process.exit(1);
    });
}

const withTelemetryFlush = (running: RunningProcess): RunningProcess => ({
  healthPort: running.healthPort,
  installationCheck: running.installationCheck,
  stop: async () => {
    const clean = await running.stop();
    await shutdownTelemetry();
    return clean;
  },
});

export function runRelay(build: BuildConsumers, options: RunOptions = {}): void {
  const start = async (): Promise<[ProcessConfig, RunningProcess]> => {
    const config = loadRelayConfigFromProcess();
    assertTelemetryRegistered(config);
    const logger = createProcessLogger(config, 'relay');
    const consumers = build(
      logger,
      config.moduleSwitches,
      deferredDatabase(),
      deferredDocumentJobs(),
    );
    return [config, withTelemetryFlush(await startRelayProcess(config, consumers))];
  };
  run('relay', start, options);
}

/** Builds the consumers, then starts the worker (and the demo's relay) with them. */
export async function startWorker(
  config: WorkerConfig,
  build: BuildConsumers,
): Promise<RunningProcess> {
  const database = deferredDatabase();
  const logger = createProcessLogger(config, 'worker');
  const documents = deferredDocumentJobs();
  const mail = deferredMail();
  const notificationMail = deferredNotificationMail();
  const consumers = build(
    logger,
    config.moduleSwitches,
    database,
    documents,
    mail,
    notificationMail,
  );
  if (config.relay === null) {
    const only = await startWorkerProcess(config, consumers, {
      database,
      documents,
      mail,
      notificationMail,
    });
    return only;
  }
  // The relay first, so the worker's health routes can report it from their first answer.
  const relay = await startRelayProcess(config.relay, consumers, { serveHealth: false });
  const worker = await startWorkerProcess(config, consumers, {
    companion: relay.probes,
    database,
    documents,
    mail,
    notificationMail,
  });
  return {
    healthPort: worker.healthPort,
    // The relay shares the worker's database, so one check covers both.
    installationCheck: worker.installationCheck,
    // Unready at once; the relay stops first, so nothing new reaches a closing worker.
    stop: async () => {
      worker.drain();
      const relayClean = await relay.stop();
      const workerClean = await worker.stop();
      return relayClean && workerClean;
    },
  };
}

/** `--with-relay` (demo only) runs the relay loop in the same process (ADR-0013 D11). */
export function runWorker(
  build: BuildConsumers,
  args: readonly string[],
  options: RunOptions = {},
): void {
  const start = async (): Promise<[ProcessConfig, RunningProcess]> => {
    const config = loadWorkerConfigFromProcess({ withRelay: args.includes(WITH_RELAY_FLAG) });
    assertTelemetryRegistered(config);
    return [config, withTelemetryFlush(await startWorker(config, build))];
  };
  run('worker', start, options);
}
