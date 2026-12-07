import 'reflect-metadata';
import { Logger } from 'nestjs-pino';
import { createApp } from './bootstrap/create-app.js';
import { ConfigValidationError, loadConfigFromProcess } from './config/index.js';

async function main(): Promise<void> {
  // Fail fast: an invalid environment stops the process before anything binds a port.
  const config = loadConfigFromProcess();
  const app = await createApp(config);
  await app.listen({ host: config.server.host, port: config.server.port });
  // One line that says which environment this process believes it is in, so a demo
  // is never mistaken for production in the logs.
  app.get(Logger).log(
    {
      deploymentProfile: config.deploymentProfile,
      nodeEnv: config.nodeEnv,
      objectStorageConfigured: config.objectStorage !== null,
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
