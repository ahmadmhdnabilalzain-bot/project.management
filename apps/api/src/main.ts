import 'reflect-metadata';
import { Logger } from 'nestjs-pino';
import { createApp } from './bootstrap/create-app.js';
import { watchAppInstallation } from './bootstrap/watch-app-installation.js';
import { ConfigValidationError, loadConfigFromProcess } from './config/index.js';
import { assertTelemetryRegistered, shutdownTelemetry } from './platform/telemetry/index.js';

async function main(): Promise<void> {
  // Fail fast: an invalid environment stops the process before anything binds a port.
  const config = loadConfigFromProcess();
  // Telemetry on without the `--import` loader means spans would be lost silently: stop instead.
  assertTelemetryRegistered(config);
  const app = await createApp(config);
  app.getHttpAdapter().getInstance().addHook('onClose', shutdownTelemetry);
  // Before listening: Fastify takes no more hooks afterwards.
  watchAppInstallation(app, config);
  await app.listen({ host: config.server.host, port: config.server.port });
  // One line that says which environment this process believes it is in, so a demo
  // is never mistaken for production in the logs.
  app.get(Logger).log(
    {
      deploymentProfile: config.deploymentProfile,
      nodeEnv: config.nodeEnv,
      objectStorageConfigured: config.objectStorage !== null,
      telemetryMode: config.telemetry.mode,
    },
    'API started',
  );
}

main().catch((error: unknown) => {
  const message =
    error instanceof ConfigValidationError
      ? error.message
      : `Startup failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
