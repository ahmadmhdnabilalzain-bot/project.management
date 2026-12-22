import { Controller, Get, Module } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { Principal } from '@pm/policy';
import { getLoggerToken, type PinoLogger } from 'nestjs-pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import { ProblemDetailsFilter } from '../http/problem-details.filter.js';
import { ACTIVE_MEMBERSHIP, type ActiveMembership } from './active-membership.js';
import { switchesWithOff } from '../../../test/support/module-switches.js';
import { MODULE_SWITCHES } from '../modules/module-switches.token.js';
import { PolicyGuard } from './policy.guard.js';
import { RequireOwnData } from './require-own-data.decorator.js';
import type { PrincipalRequest } from './request-principal.js';

const logs = { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() };

const member: Principal = {
  userId: 'user-1',
  tenantId: 't1',
  orgId: 'org-1',
  partyType: 'consultant',
  assignments: [],
};

@Controller('v1/me/things')
class MineController {
  @Get()
  @RequireOwnData('notification:view')
  list(): { ok: true } {
    return { ok: true };
  }
}

let app: NestFastifyApplication | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
  Object.values(logs).forEach((fn) => fn.mockClear());
});

async function call(
  principal: Principal | undefined,
  membership?: ActiveMembership,
  switches = switchesWithOff(),
) {
  @Module({
    controllers: [MineController],
    providers: [
      PolicyGuard,
      { provide: ACTIVE_MEMBERSHIP, useValue: membership },
      { provide: MODULE_SWITCHES, useValue: switches },
    ],
  })
  class TestModule {}
  const moduleRef = await Test.createTestingModule({ imports: [TestModule] })
    .useMocker((token) => (token === getLoggerToken(PolicyGuard.name) ? logs : undefined))
    .compile();
  const server = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  server.useGlobalFilters(new ProblemDetailsFilter(createStub<PinoLogger>(logs)));
  server.useGlobalGuards(moduleRef.get(PolicyGuard));
  server
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      const target: PrincipalRequest = request;
      if (principal) target.principal = principal;
      done();
    });
  await server.init();
  await server.getHttpAdapter().getInstance().ready();
  app = server;
  return server.inject({ method: 'GET', url: '/v1/me/things' });
}

const active: ActiveMembership = { isActive: () => Promise.resolve(true) };

describe('@RequireOwnData over HTTP', () => {
  it('allows an active member who holds no role', async () => {
    const asked: unknown[] = [];
    const response = await call(member, {
      isActive: (principal) => {
        asked.push(principal);
        return Promise.resolve(true);
      },
    });
    expect(response.statusCode).toBe(200);
    expect(asked).toEqual([member]);
  });

  it('answers 401 without a principal', async () => {
    expect((await call(undefined, active)).statusCode).toBe(401);
  });

  it('answers 403 and logs the reason for someone who is no longer a member', async () => {
    const response = await call(member, { isActive: () => Promise.resolve(false) });
    expect(response.statusCode).toBe(403);
    expect(logs.info).toHaveBeenCalledWith(
      {
        principalId: 'user-1',
        permission: 'notification:view',
        resourceType: 'notification',
        effect: 'deny',
        reason: 'NO_GRANT',
      },
      'Authorization decision',
    );
  });

  it('answers MODULE_DISABLED when the module of the permission is off', async () => {
    const off = {
      ...switchesWithOff(),
      isResourceEnabled: (name: string) => name !== 'notification',
    };
    const response = await call(member, active, off);
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: 'MODULE_DISABLED' });
  });

  it('refuses when membership cannot be checked', async () => {
    expect((await call(member, undefined)).statusCode).toBe(403);
    const failing = { isActive: () => Promise.reject(new Error('down')) };
    expect((await call(member, failing)).statusCode).toBe(500);
  });
});
