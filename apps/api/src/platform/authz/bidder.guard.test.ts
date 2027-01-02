import { Controller, Get, Module, Post } from '@nestjs/common';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { Principal } from '@pm/policy';
import { getLoggerToken, type PinoLogger } from 'nestjs-pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import { switchesWithOff } from '../../../test/support/module-switches.js';
import { ProblemDetailsFilter } from '../http/problem-details.filter.js';
import { MODULE_SWITCHES } from '../modules/module-switches.token.js';
import { BidderRoute } from './bidder-route.decorator.js';
import { PolicyGuard } from './policy.guard.js';
import { PRINCIPAL_SOURCE, type PrincipalSource, type RouteKind } from './principal-source.js';
import type { PrincipalRequest } from './request-principal.js';
import { RequireOwnData } from './require-own-data.decorator.js';

// The guard's own rules for `@BidderRoute`; what a bidder reaches is the database's to say.

const logs = { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() };
const person: Principal = {
  userId: 'user-1',
  tenantId: 't1',
  orgId: 'org-1',
  partyType: 'other',
  assignments: [],
};

@Controller('v1/bids')
class BidsController {
  @Get()
  @BidderRoute()
  read(): { ok: true } {
    return { ok: true };
  }

  @Post()
  @BidderRoute()
  write(): { ok: true } {
    return { ok: true };
  }

  @Post('answer')
  @BidderRoute('tender_invitation:edit')
  answer(): { ok: true } {
    return { ok: true };
  }

  @Get('two')
  @BidderRoute()
  @RequireOwnData('notification:view')
  both(): { ok: true } {
    return { ok: true };
  }
}

const authenticate = vi.fn((_request: unknown, _route: RouteKind) => Promise.resolve());
const source: PrincipalSource = { authenticate, recordSuspendedRead: () => Promise.resolve() };

let signedIn = true;
const apps: NestFastifyApplication[] = [];

async function start(off: Parameters<typeof switchesWithOff>): Promise<NestFastifyApplication> {
  @Module({
    controllers: [BidsController],
    providers: [
      PolicyGuard,
      { provide: PRINCIPAL_SOURCE, useValue: source },
      { provide: MODULE_SWITCHES, useValue: switchesWithOff(...off) },
    ],
  })
  class TestModule {}
  const moduleRef = await Test.createTestingModule({ imports: [TestModule] })
    .useMocker((token) => (token === getLoggerToken(PolicyGuard.name) ? logs : undefined))
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.useGlobalFilters(new ProblemDetailsFilter(createStub<PinoLogger>(logs)));
  app.useGlobalGuards(moduleRef.get(PolicyGuard));
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      if (signedIn) (request as PrincipalRequest).principal = person;
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  apps.push(app);
  return app;
}

let app: NestFastifyApplication;
beforeAll(async () => {
  app = await start([]);
});
afterAll(async () => {
  await Promise.all(apps.map((one) => one.close()));
});

const status = async (method: 'GET' | 'POST', url: string, on = app) =>
  (await on.inject({ method, url })).statusCode;

describe('@BidderRoute over HTTP', () => {
  it('asks the source for the person and their company, and lets a read through', async () => {
    authenticate.mockClear();

    expect(await status('GET', '/v1/bids')).toBe(200);
    expect(authenticate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ bidder: true, ownData: false }),
    );
  });

  it('asks for a sign-in', async () => {
    signedIn = false;

    expect(await status('GET', '/v1/bids')).toBe(401);
    signedIn = true;
  });

  it('never opens a write', async () => {
    expect(await status('POST', '/v1/bids')).toBe(403);
  });

  it('opens a write that names what a bidder writes', async () => {
    expect(await status('POST', '/v1/bids/answer')).toBe(201);
  });

  it('refuses a route that declares a second kind of access', async () => {
    expect(await status('GET', '/v1/bids/two')).toBe(403);
  });

  it('is off with the tendering module', async () => {
    const off = await start(['tendering']);

    expect(await status('GET', '/v1/bids', off)).toBe(404);
  });
});
