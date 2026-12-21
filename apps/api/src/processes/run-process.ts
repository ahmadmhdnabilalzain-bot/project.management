/** The body of every background entrypoint: check, start, then wait for SIGTERM. */
import type { ProcessConfig } from '../config/process-config.js';
import type { ConsumerDefinition } from '../platform/events/consumers/define-consumer.js';
import { assertTelemetryRegistered, shutdownTelemetry } from '../platform/telemetry/index.js';
import { ConfigValidationError } from '../config/index.js';
import {
  loadRelayConfigFromProcess,
  loadWorkerConfigFromProcess,
} from '../config/process-config.js';
import { createProcessLogger, type RunningProcess, stopOnSignals } from './process-runtime.js';
import { startRelayProcess } from './relay-process.js';
import { startWorkerProcess } from './worker-process.js';

const WITH_RELAY_FLAG = '--with-relay';

function run(service: 'relay' | 'worker', start: () => Promise<[ProcessConfig, RunningProcess]>) {
  start()
    .then(([config, running]) => {
      stopOnSignals(running, {
        timeoutMs: config.shutdownTimeoutMs,
        logger: createProcessLogger(config, service),
      });
    })
    .catch((error: unknown) => {
      const message =
        error instanceof ConfigValidationError
          ? error.message
          : `Startup failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
      process.stderr.write(`${message}\n`);
      process.exit(1);
    });
}

const withTelemetryFlush = (running: RunningProcess): RunningProcess => ({
  healthPort: running.healthPort,
  stop: async () => {
    const clean = await running.stop();
    await shutdownTelemetry();
    return clean;
  },
});

export function runRelay(consumers: readonly ConsumerDefinition[]): void {
  run('relay', async () => {
    const config = loadRelayConfigFromProcess();
    assertTelemetryRegistered(config);
    return [config, withTelemetryFlush(await startRelayProcess(config, consumers))];
  });
}

/** `--with-relay` (demo only) runs the relay loop in the same process (ADR-0013 D11). */
export function runWorker(consumers: readonly ConsumerDefinition[], args: readonly string[]): void {
  run('worker', async () => {
    const config = loadWorkerConfigFromProcess({ withRelay: args.includes(WITH_RELAY_FLAG) });
    assertTelemetryRegistered(config);
    const worker = await startWorkerProcess(config, consumers);
    if (config.relay === null) {
      return [config, withTelemetryFlush(worker)];
    }
    const relay = await startRelayProcess(config.relay, consumers);
    return [
      config,
      withTelemetryFlush({
        healthPort: worker.healthPort,
        // The relay stops first, so nothing new is published into a closing worker.
        stop: async () => {
          const relayClean = await relay.stop();
          const workerClean = await worker.stop();
          return relayClean && workerClean;
        },
      }),
    ];
  });
}
