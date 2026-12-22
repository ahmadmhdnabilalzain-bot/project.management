import { NestFactory } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Logger } from 'nestjs-pino';
import { AppModule } from '../app.module.js';
import type { AppConfig } from '../config/index.js';
import { Database } from '../platform/database/database.js';
import { configureHttpApp, createFastifyAdapter } from './configure-http-app.js';

/**
 * Outside `local` an unfit database login stops startup (the app is closed and the error
 * rethrown). In `local`, where tooling may connect as anything, it is only reported.
 */
async function checkRuntimeRole(app: NestFastifyApplication, config: AppConfig): Promise<void> {
  try {
    await app.get(Database).assertRestrictedRuntimeRole();
  } catch (error) {
    if (config.deploymentProfile !== 'local') {
      await app.close();
      throw error;
    }
    app
      .get(Logger)
      .warn({ err: error }, 'DEPLOYMENT_PROFILE=local: this database login is refused elsewhere');
  }
}

/** Builds the fully configured application (not yet listening). */
export async function createApp(config: AppConfig): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(config),
    createFastifyAdapter(config),
    // Nest declares its options as a class but only reads fields from it.
    // On a failed start Nest would print its buffered lines itself, as plain text with no
    // installation stamp, and exit. Instead the error is rethrown to `main`, which writes the one
    // stamped line, and the buffer is flushed here, once the application's logger is in place.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
    { bufferLogs: true, abortOnError: false, autoFlushLogs: false },
  );
  app.useLogger(app.get(Logger));
  app.flushLogs();
  app.enableShutdownHooks();
  await checkRuntimeRole(app, config);
  await configureHttpApp(app, config);
  app
    .get(Logger)
    .log({ modulesDisabled: config.moduleSwitches.disabled }, 'module switches applied');
  return app;
}
