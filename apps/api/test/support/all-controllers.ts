/** Every controller that can serve a request, for the rules that must hold for all routes. */
import type { Type } from '@nestjs/common';
import { NestApplicationContextOptions } from '@nestjs/common/interfaces/nest-application-context-options.interface.js';
import { ModulesContainer, NestFactory } from '@nestjs/core';
import { AppModule } from '../../src/app.module.js';
import { loadConfig } from '../../src/config/load-config.js';
import { REGISTRY } from '../../src/modules/registry.js';
import { authTestEnvironment } from '../../src/config/auth-test-environment.js';
import { TEST_INSTALLATION } from './installation-identity.js';

/**
 * The application as an installation with sign-in and every module boots it. Preview mode scans the
 * whole module graph without creating a provider, so nothing here needs a database or a network.
 */
async function bootedControllers(): Promise<Type<unknown>[]> {
  const config = loadConfig({
    ...authTestEnvironment,
    ...TEST_INSTALLATION,
    DEPLOYMENT_PROFILE: 'local',
    DATABASE_URL: 'postgres://pm_app:pw-fixture@localhost:5432/pm',
    LOG_LEVEL: 'silent',
    // Every module: the one that is off by default has to be named.
    MODULES_ENABLED: 'regulations',
  });
  const options = new NestApplicationContextOptions();
  Object.assign(options, { preview: true, logger: false });
  const context = await NestFactory.createApplicationContext(AppModule.register(config), options);
  const modules = context.get(ModulesContainer);
  return [...modules.values()].flatMap((module) =>
    [...module.controllers.values()].map(({ metatype }) => metatype as Type<unknown>),
  );
}

// A switched-off module serves real routes through its stand-in, which a full installation lacks.
const offControllers = REGISTRY.flatMap(({ whenOff }) =>
  whenOff ? (Reflect.getMetadata('controllers', whenOff) as Type<unknown>[]) : [],
);

export const allControllers: readonly Type<unknown>[] = [
  ...(await bootedControllers()),
  ...offControllers,
];
