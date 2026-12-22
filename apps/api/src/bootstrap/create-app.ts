import { NestFactory } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Logger } from 'nestjs-pino';
import { AppModule } from '../app.module.js';
import type { AppConfig } from '../config/index.js';
import { ColumnEncryption } from '../platform/crypto/column-encryption.js';
import { PersonDataKeys } from '../platform/crypto/person-data-keys.js';
import { proveKeysAtStartup } from '../platform/crypto/startup-canary.js';
import { Database } from '../platform/database/database.js';
import { isSingleTenantProfile } from '../platform/installation/index.js';
import { configureHttpApp, createFastifyAdapter } from './configure-http-app.js';
import { watchAppInstallation, type WatchAppOptions } from './watch-app-installation.js';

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
    app.get(Logger).warn({
      message: 'DEPLOYMENT_PROFILE=local: this database login is refused elsewhere',
      err: error,
    });
  }
}

/** Outside `local` and `demo`, an installation that is not single-tenant stops startup. */
async function checkInstallation(app: NestFastifyApplication, config: AppConfig): Promise<void> {
  if (!isSingleTenantProfile(config.deploymentProfile)) {
    return;
  }
  try {
    await app.get(Database).installation.check();
  } catch (error) {
    await app.close();
    throw error;
  }
}

/**
 * Outside `local` and `demo`, a key store that cannot open the installation's data stops startup.
 * A sealed or silent store does not: readiness says so, and the process waits for the operator.
 */
async function checkKeys(app: NestFastifyApplication, config: AppConfig): Promise<void> {
  if (!isSingleTenantProfile(config.deploymentProfile) || config.crypto.provider !== 'transit') {
    return;
  }
  const logger = app.get(Logger);
  try {
    const found = await proveKeysAtStartup(
      app.get(Database),
      app.get(PersonDataKeys),
      app.get(ColumnEncryption),
    );
    if (found.state === 'no-canary') {
      logger.warn({ message: 'No key canary is planted: run keys:canary plant <tenant>' });
    }
    if (found.state === 'store-unavailable') {
      logger.error({
        message: 'The key store did not answer, so its keys are not proven; run keys:canary check',
        reason: found.reason,
      });
    }
  } catch (error) {
    await app.close();
    throw error;
  }
}

export interface CreateAppOptions {
  /** Tests only: how often the installation is rechecked, and what stands in for exiting. */
  readonly installationWatch?: WatchAppOptions;
}

/** Builds the fully configured application (not yet listening). */
export async function createApp(
  config: AppConfig,
  { installationWatch }: CreateAppOptions = {},
): Promise<NestFastifyApplication> {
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
  await checkInstallation(app, config);
  await checkKeys(app, config);
  await configureHttpApp(app, config);
  app
    .get(Logger)
    .log({ message: 'module switches applied', modulesDisabled: config.moduleSwitches.disabled });
  // Part of building the app, so that no entry point can serve without it. Fastify takes no more
  // hooks once it listens.
  watchAppInstallation(app, config, installationWatch);
  return app;
}
