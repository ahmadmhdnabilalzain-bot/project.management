/** The body of every background entrypoint: check, start, then wait for SIGTERM. */
import type { ModuleSwitches } from '@pm/contracts';
import type { ProcessConfig } from '../config/process-config.js';
import type { ConsumerDefinition } from '../platform/events/consumers/define-consumer.js';
import type { EventLogger } from '../platform/events/observability/ports.js';
import { watchInstallation } from '../platform/installation/index.js';
import { assertTelemetryRegistered, shutdownTelemetry } from '../platform/telemetry/index.js';
import { ConfigValidationError } from '../config/index.js';
import {
  loadRelayConfigFromProcess,
  loadWorkerConfigFromProcess,
} from '../config/process-config.js';
import {
  createProcessLogger,
  failOnUnhandledRejection,
  type RunningProcess,
  stopOnSignals,
} from './process-runtime.js';
import { startRelayProcess } from './relay-process.js';
import { startWorkerProcess } from './worker-process.js';

/** The consumers log through the process's logger, which exists once the configuration is read. */
export type BuildConsumers = (
  logger: EventLogger,
  switches: ModuleSwitches,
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
  // Usable before the configuration is read, so that even a refused start logs one JSON line.
  const boot = createProcessLogger({ logLevel: 'info', version: 'unknown' }, service);
  failOnUnhandledRejection(boot);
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
      if (error instanceof ConfigValidationError) {
        boot.fatal({ code: 'CONFIG_INVALID' }, error.message);
      } else {
        boot.fatal({ code: 'STARTUP_FAILED', err: error }, 'startup failed');
      }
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
    const consumers = build(createProcessLogger(config, 'relay'), config.moduleSwitches);
    return [config, withTelemetryFlush(await startRelayProcess(config, consumers))];
  };
  run('relay', start, options);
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
    const consumers = build(createProcessLogger(config, 'worker'), config.moduleSwitches);
    if (config.relay === null) {
      return [config, withTelemetryFlush(await startWorkerProcess(config, consumers))];
    }
    // The relay first, so the worker's health routes can report it from their first answer.
    const relay = await startRelayProcess(config.relay, consumers, { serveHealth: false });
    const worker = await startWorkerProcess(config, consumers, relay.probes);
    return [
      config,
      withTelemetryFlush({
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
      }),
    ];
  };
  run('worker', start, options);
}
