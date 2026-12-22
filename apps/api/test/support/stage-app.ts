import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { Principal } from '@pm/policy';
import { AppModule } from '../../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../../src/bootstrap/configure-http-app.js';
import type { PrincipalRequest } from '../../src/platform/authz/index.js';
import { Database } from '../../src/platform/database/database.js';
import { testConfig } from './attachments-fixtures.js';
import type { MigratedPostgres } from './migrated-postgres.js';

/** The whole application over the test database; `principal` says who the next request is from. */
export async function bootStageApp(
  postgres: MigratedPostgres,
  principal: () => Principal,
): Promise<NestFastifyApplication> {
  const config = testConfig();
  const database = postgres.createAppDatabase(4);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    .useValue({
      // The harness owns the pool and ends it, so the app gets no shutdown hook of its own.
      withScope: database.withScope.bind(database),
      withTenant: database.withTenant.bind(database),
    })
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      (request as PrincipalRequest).principal = principal();
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}
