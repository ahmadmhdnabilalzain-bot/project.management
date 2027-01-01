import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { Principal } from '@pm/policy';
import { AppModule } from '../../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../../src/bootstrap/configure-http-app.js';
import { BlockerFlow } from '../../src/modules/blockers/blocker.flow.js';
import { Database } from '../../src/platform/database/database.js';
import { testConfig } from './attachments-fixtures.js';
import { type BlockerFixture, NO_ENGINE } from './blocker-fixture.js';

/** The booted application over the fixture's database, with `caller` standing for the session. */
export async function startBlockerApp(
  f: BlockerFixture,
  caller: () => Principal | undefined,
  disabled = '',
): Promise<NestFastifyApplication> {
  const config = testConfig({ MODULES_DISABLED: disabled });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    // Every application shares the fixture's pool, which the fixture closes.
    .useValue(
      Object.assign(Object.create(f.db.database) as Database, {
        onApplicationShutdown: () => Promise.resolve(),
      }),
    )
    .overrideProvider(BlockerFlow)
    .useValue(NO_ENGINE)
    .compile();
  const built = moduleRef.createNestApplication<NestFastifyApplication>(
    createFastifyAdapter(config),
  );
  await configureHttpApp(built, config);
  built
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      Object.assign(request, { principal: caller() });
      done();
    });
  await built.init();
  await built.getHttpAdapter().getInstance().ready();
  return built;
}
