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
import { ACTIVE_MEMBERSHIP, type ActiveMembership } from './active-membership.js';
import { AuthorisedInService } from './authorised-in-service.decorator.js';
import { CompanyRoute } from './company-route.decorator.js';
import { PolicyGuard } from './policy.guard.js';
import { PRINCIPAL_SOURCE, type PrincipalSource } from './principal-source.js';
import type { PrincipalRequest } from './request-principal.js';
import { RequireOwnData } from './require-own-data.decorator.js';
import { RequireReference } from './require-reference.decorator.js';

// The guard's own rules for `@RequireReference`; who reads each list is tested in `@pm/policy`.

const logs = { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() };
const member: Principal = {
  userId: 'user-1',
  tenantId: 't1',
  orgId: 'org-1',
  partyType: 'consultant',
  assignments: [],
};

@Controller('v1/things')
class ThingsController {
  @Get()
  @RequireReference('document_type:view')
  list(): { ok: true } {
    return { ok: true };
  }

  @Post()
  @RequireReference('document_type:view')
  write(): { ok: true } {
    return { ok: true };
  }

  @Get('two')
  @RequireOwnData('notification:view')
  @RequireReference('document_type:view')
  both(): { ok: true } {
    return { ok: true };
  }

  @Get('company-own')
  @RequireOwnData('notification:view')
  @CompanyRoute()
  companyOwn(): { ok: true } {
    return { ok: true };
  }

  @Get('in-service')
  @AuthorisedInService()
  @RequireReference('document_type:view')
  inService(): { ok: true } {
    return { ok: true };
  }
}

let app: NestFastifyApplication;
const authenticate = vi.fn(() => Promise.resolve());
const source: PrincipalSource = {
  authenticate,
  recordSuspendedRead: () => Promise.resolve(),
};
const active: ActiveMembership = { isActive: () => Promise.resolve(true) };

beforeAll(async () => {
  @Module({
    controllers: [ThingsController],
    providers: [
      PolicyGuard,
      { provide: ACTIVE_MEMBERSHIP, useValue: active },
      { provide: PRINCIPAL_SOURCE, useValue: source },
      { provide: MODULE_SWITCHES, useValue: switchesWithOff() },
    ],
  })
  class TestModule {}
  const moduleRef = await Test.createTestingModule({ imports: [TestModule] })
    .useMocker((token) => (token === getLoggerToken(PolicyGuard.name) ? logs : undefined))
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.useGlobalFilters(new ProblemDetailsFilter(createStub<PinoLogger>(logs)));
  app.useGlobalGuards(moduleRef.get(PolicyGuard));
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      (request as PrincipalRequest).principal = member;
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
});

describe('@RequireReference over HTTP', () => {
  it('serves a read to an active member', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/things' })).statusCode).toBe(200);
  });

  it('signs in without a project, as a reference read', async () => {
    authenticate.mockClear();
    await app.inject({ method: 'GET', url: '/v1/things' });

    expect(authenticate).toHaveBeenCalledWith(expect.anything(), {
      bidder: false,
      ownData: false,
      company: false,
      reference: true,
    });
  });

  it('never opens a write', async () => {
    expect((await app.inject({ method: 'POST', url: '/v1/things' })).statusCode).toBe(403);
  });

  it('refuses a route that declares two kinds of access', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/things/two' })).statusCode).toBe(403);
  });

  it('refuses a company route without a permission to judge', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/things/company-own' });

    expect(response.statusCode).toBe(403);
  });

  it('refuses a reference read that its service is also said to decide', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/things/in-service' });

    expect(response.statusCode).toBe(403);
  });
});
