import 'reflect-metadata';
import { Logger } from 'nestjs-pino';
import { createApp } from './bootstrap/create-app.js';
import { readInstallationFromProcess } from './config/client-folder-config.js';
import { loadConfigFromProcess } from './config/index.js';
import { confinementProblem } from './platform/process/confine.js';
import { reportStartupFailure } from './platform/logging/startup-failure.js';
import { assertTelemetryRegistered, shutdownTelemetry } from './platform/telemetry/index.js';
import { createProcessLogger, failOnUnhandledErrors } from './processes/process-runtime.js';

// An error outside the startup chain, or after it, still leaves one stamped and redacted line.
failOnUnhandledErrors(
  createProcessLogger({ logLevel: 'info', ...readInstallationFromProcess() }, 'api'),
);

async function main(): Promise<void> {
  // Fail fast: an invalid environment stops the process before anything binds a port.
  const config = loadConfigFromProcess();
  // Telemetry on without the `--import` loader means spans would be lost silently: stop instead.
  assertTelemetryRegistered(config);
  const app = await createApp(config);
  app.getHttpAdapter().getInstance().addHook('onClose', shutdownTelemetry);
  await app.listen({ host: config.server.host, port: config.server.port });
  // One line that says which environment this process believes it is in, so a demo
  // is never mistaken for production in the logs.
  // nestjs-pino files a second argument under `context`, so the text travels as `message`.
  app.get(Logger).log({
    message: 'API started',
    deploymentProfile: config.deploymentProfile,
    nodeEnv: config.nodeEnv,
    objectStorageConfigured: config.objectStorage !== null,
    telemetryMode: config.telemetry.mode,
  });
  // A print copy is made in the API: where that cannot be confined, it is refused, and said here.
  const unconfined = await confinementProblem();
  if (unconfined !== null) {
    app.get(Logger).error({ message: unconfined, code: 'CONFINEMENT_UNAVAILABLE' });
  }
}

main().catch((error: unknown) => {
  reportStartupFailure('api', error);
  process.exit(1);
});
