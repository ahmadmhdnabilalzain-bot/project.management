import 'reflect-metadata';
import { createApp } from './bootstrap/create-app.js';
import { ConfigValidationError, loadConfigFromProcess } from './config/index.js';

async function main(): Promise<void> {
  // Fail fast: an invalid environment stops the process before anything binds a port.
  const config = loadConfigFromProcess();
  const app = await createApp(config);
  await app.listen({ host: config.server.host, port: config.server.port });
}

main().catch((error: unknown) => {
  const message =
    error instanceof ConfigValidationError
      ? error.message
      : `Startup failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
