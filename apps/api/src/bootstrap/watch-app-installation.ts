import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Logger } from 'nestjs-pino';
import type { AppConfig } from '../config/index.js';
import { Database } from '../platform/database/database.js';
import {
  type InstallationLogger,
  isSingleTenantProfile,
  watchInstallation,
} from '../platform/installation/index.js';

/** How long requests in flight may take once the installation is refused. */
const CLOSE_TIMEOUT_MS = 25_000;

export interface WatchAppOptions {
  readonly exit?: (code: number) => void;
  readonly intervalMs?: number;
}

/**
 * Outside `local` and `demo`, keeps asking whether the installation is still single-tenant. When
 * it is not, the API closes and exits 1; the restart is then refused by the startup check.
 */
export function watchAppInstallation(
  app: NestFastifyApplication,
  config: AppConfig,
  { exit = (code) => process.exit(code), intervalMs }: WatchAppOptions = {},
): void {
  if (!isSingleTenantProfile(config.deploymentProfile)) {
    return;
  }
  const nest = app.get(Logger);
  // nestjs-pino files a second argument under `context`, so the text travels as `message`.
  const logger: InstallationLogger = {
    error: (details, message) => {
      nest.error({ ...details, message });
    },
    fatal: (details, message) => {
      nest.fatal({ ...details, message });
    },
  };
  const database = app.get(Database);
  const watch = watchInstallation({
    check: database.installation.check,
    logger,
    onRefused: () => {
      setTimeout(exit, CLOSE_TIMEOUT_MS, 1).unref();
      app.close().then(
        () => {
          exit(1);
        },
        (error: unknown) => {
          logger.error({ err: error }, 'closing after a refused installation failed');
          exit(1);
        },
      );
    },
    ...(intervalMs === undefined ? {} : { intervalMs }),
  });
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onClose', () => {
      watch.stop();
      return Promise.resolve();
    });
}
