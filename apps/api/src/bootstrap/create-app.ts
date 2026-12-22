import { NestFactory } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Logger } from 'nestjs-pino';
import { AppModule } from '../app.module.js';
import type { AppConfig } from '../config/index.js';
import { Database } from '../platform/database/database.js';
import { isSingleTenantProfile } from '../platform/installation/index.js';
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

/** Outside `local` and `demo`, an installation that is not single-tenant stops startup. */
async function checkInstallation(app: NestFastifyApplication, config: AppConfig): Promise<void> {
  if (!isSingleTenantProfile(config.deploymentProfile)) {
    return;
  }
  try {
    await app.get(Database).assertSingleTenantInstallation();
  } catch (error) {
    await app.close();
    throw error;
  }
}

/** Builds the fully configured application (not yet listening). */
export async function createApp(config: AppConfig): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(config),
    createFastifyAdapter(config),
    // Nest declares its options as a class but only reads fields from it.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
    { bufferLogs: true },
  );
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  await checkRuntimeRole(app, config);
  await checkInstallation(app, config);
  await configureHttpApp(app, config);
  return app;
}
