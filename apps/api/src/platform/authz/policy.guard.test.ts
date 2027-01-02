import { Controller, Get, Post, Module, Req, UseGuards } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { Principal, ProjectStage, ResourceContext } from '@pm/policy';
import { getLoggerToken, type PinoLogger } from 'nestjs-pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import { Database } from '../database/database.js';
import { ProblemDetailsFilter } from '../http/problem-details.filter.js';
import type { ActorContext } from '../../modules/tenancy/domain/actor-context.js';
import { switchesWithOff } from '../../../test/support/module-switches.js';
import { MODULE_SWITCHES } from '../modules/module-switches.token.js';
import { AuthorisedInService } from './authorised-in-service.decorator.js';
import { ACTIVE_MEMBERSHIP } from './active-membership.js';
import { RequireOwnData } from './require-own-data.decorator.js';
import { AuthzModule } from './authz.module.js';
import { PolicyGuard } from './policy.guard.js';
import { PROJECT_STAGE_READER, type ProjectStageReader } from './project-stage-reader.js';
import { PRINCIPAL_SOURCE, type PrincipalSource } from './principal-source.js';
import { Public } from './public.decorator.js';
import {
  AlsoRequirePermission,
  RequirePermission,
  TakesACopy,
} from './require-permission.decorator.js';
import { RequireStepUp, STEP_UP_CHECK, type StepUpCheck, StepUpRequiredError } from './step-up.js';
import { getRequestActor, type PrincipalRequest } from './request-principal.js';

const TENANT = 't1';
const PROJECT = 'p1';
const ORG = 'org-1';
const HTTP = { ok: 200, unauthorized: 401, forbidden: 403, notFound: 404 } as const;

const logs = { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() };
const logger = createStub<PinoLogger>(logs);

const records: Record<string, ResourceContext> = {
  'rfi-1': { tenantId: TENANT, projectId: PROJECT, ownerOrgId: ORG, id: 'rfi-1' },
  'rfi-other-project': {
    tenantId: TENANT,
    projectId: 'p2',
    ownerOrgId: ORG,
    id: 'rfi-other-project',
  },
};

const resolveRfi = (request: PrincipalRequest): ResourceContext | undefined =>
  records[(request.params as { id: string }).id];

@Controller('rfis')
@UseGuards(PolicyGuard)
class RfiController {
  @Get(':id')
  @RequirePermission('rfi:view', resolveRfi)
  read(): { ok: true } {
    return { ok: true };
  }

  @Get(':id/create')
  @RequirePermission('rfi:create', resolveRfi)
  create(): { ok: true } {
    return { ok: true };
  }

  @Get(':id/view-and-create')
  @RequirePermission('rfi:view', resolveRfi)
  @AlsoRequirePermission('rfi:create')
  viewAndCreate(): { ok: true } {
    return { ok: true };
  }

  @Get(':id/view-twice')
  @RequirePermission('rfi:view', resolveRfi)
  @AlsoRequirePermission('rfi:view')
  viewTwice(): { ok: true } {
    return { ok: true };
  }

  @Get(':id/also-alone')
  @AuthorisedInService()
  @AlsoRequirePermission('rfi:view')
  alsoAlone(): { ok: true } {
    return { ok: true };
  }

  @Get(':id/actor')
  @RequirePermission('rfi:view', resolveRfi)
  actor(@Req() request: PrincipalRequest): { actor: ActorContext | undefined } {
    return { actor: getRequestActor(request) };
  }

  @Get(':id/sign')
  @RequirePermission('rfi:view', resolveRfi)
  @RequireStepUp({ minAcr: 'pm-password', maxAgeSeconds: 300 })
  sign(): { ok: true } {
    return { ok: true };
  }

  @Get(':id/in-service')
  @AuthorisedInService()
  inService(@Req() request: PrincipalRequest): { actor: ActorContext | undefined } {
    return { actor: getRequestActor(request) };
  }

  @Post(':id/in-service')
  @AuthorisedInService()
  decideInService(): { ok: true } {
    return { ok: true };
  }

  @Get(':id/in-service-and-public')
  @AuthorisedInService()
  @Public()
  inServiceAndPublic(): string {
    return 'never';
  }

  @Get(':id/in-service-and-copy')
  @AuthorisedInService()
  @TakesACopy()
  inServiceAndCopy(): string {
    return 'never';
  }

  @Get(':id/in-service-and-permission')
  @AuthorisedInService()
  @RequirePermission('rfi:view', resolveRfi)
  inServiceAndPermission(): { ok: true } {
    return { ok: true };
  }

  @Get(':id/in-service-and-step-up')
  @AuthorisedInService()
  @RequireStepUp({ minAcr: 'pm-password', maxAgeSeconds: 300 })
  inServiceAndStepUp(): { ok: true } {
    return { ok: true };
  }

  @Get(':id/in-service-and-own-data')
  @AuthorisedInService()
  @RequireOwnData('notification:view')
  inServiceAndOwnData(): { ok: true } {
    return { ok: true };
  }

  @Get(':id/unannotated')
  unannotated(): { ok: true } {
    return { ok: true };
  }
}

@Controller('mine')
@UseGuards(PolicyGuard)
class OwnDataController {
  @Get('sign')
  @RequireOwnData('notification:view')
  @RequireStepUp({ minAcr: 'pm-password', maxAgeSeconds: 300 })
  sign(): { ok: true } {
    return { ok: true };
  }
}

@Module({ controllers: [RfiController, OwnDataController], providers: [PolicyGuard] })
class TestModule {}

const auditor: Principal = {
  userId: 'user-1',
  tenantId: TENANT,
  orgId: ORG,
  partyType: 'consultant',
  hostTenant: true,
  assignments: [{ roleId: 'read_only_auditor', scope: { level: 'project', projectId: PROJECT } }],
};

let app: NestFastifyApplication | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
  Object.values(logs).forEach((fn) => fn.mockClear());
});

async function start(
  principal: Principal | undefined,
  disabled: readonly string[] = [],
  stages?: ProjectStageReader,
  stepUp?: StepUpCheck,
) {
  const switches = switchesWithOff(...disabled);
  const moduleRef = await Test.createTestingModule({ imports: [TestModule] })
    .useMocker((token) => {
      if (token === MODULE_SWITCHES) return switches;
      if (token === PROJECT_STAGE_READER) return stages;
      if (token === STEP_UP_CHECK) return stepUp;
      if (token === ACTIVE_MEMBERSHIP) return { isActive: () => Promise.resolve(true) };
      return token === getLoggerToken(PolicyGuard.name) ? logs : undefined;
    })
    .compile();
  const started = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  started.useGlobalFilters(new ProblemDetailsFilter(logger));
  started
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      const target: PrincipalRequest = request;
      if (principal) target.principal = principal;
      done();
    });
  await started.init();
  await started.getHttpAdapter().getInstance().ready();
  app = started;
  return started;
}

describe('PolicyGuard over HTTP', () => {
  it('lets a signed-in caller reach a route that decides permission per record', async () => {
    const server = await start(auditor);
    const response = await server.inject({ method: 'GET', url: '/rfis/rfi-1/in-service' });
    expect(response.statusCode).toBe(HTTP.ok);
    expect(response.json()).toEqual({ actor: { tenantId: TENANT, actorUserId: 'user-1' } });
  });

  it('refuses a suspended party a write on such a route, before the service is reached', async () => {
    const server = await start({ ...auditor, suspended: true });
    const response = await server.inject({ method: 'POST', url: '/rfis/rfi-1/in-service' });
    expect(response.statusCode).toBe(HTTP.forbidden);
  });

  it('refuses an anonymous caller on such a route (401)', async () => {
    const server = await start(undefined);
    const response = await server.inject({ method: 'GET', url: '/rfis/rfi-1/in-service' });
    expect(response.statusCode).toBe(HTTP.unauthorized);
  });

  it.each([
    'in-service-and-permission',
    'in-service-and-own-data',
    'in-service-and-public',
    'in-service-and-copy',
    'in-service-and-step-up',
  ])('refuses a route that names two ways to authorise (%s)', async (route) => {
    const server = await start(auditor);
    const response = await server.inject({ method: 'GET', url: `/rfis/rfi-1/${route}` });
    expect(response.statusCode).toBe(HTTP.forbidden);
  });

  it('allows a granted permission (200)', async () => {
    const server = await start(auditor);
    const response = await server.inject({ method: 'GET', url: '/rfis/rfi-1' });
    expect(response.statusCode).toBe(HTTP.ok);
    expect(response.json()).toEqual({ ok: true });
  });

  it('asks a route with two permissions for both, and refuses when either is missing', async () => {
    const server = await start(auditor);
    const both = await server.inject({ method: 'GET', url: '/rfis/rfi-1/view-twice' });
    const oneShort = await server.inject({ method: 'GET', url: '/rfis/rfi-1/view-and-create' });
    const hidden = await server.inject({
      method: 'GET',
      url: '/rfis/rfi-other-project/view-and-create',
    });

    expect(both.statusCode).toBe(HTTP.ok);
    expect(oneShort.statusCode).toBe(HTTP.forbidden);
    expect(hidden.statusCode).toBe(HTTP.notFound);
    expect(logs.info).toHaveBeenCalledWith(
      expect.objectContaining({ permission: 'rfi:create', effect: 'deny' }),
      'Authorization decision',
    );
  });

  it('refuses a second permission on a route without a first', async () => {
    const server = await start(auditor);
    const response = await server.inject({ method: 'GET', url: '/rfis/rfi-1/also-alone' });
    expect(response.statusCode).toBe(HTTP.forbidden);
  });

  it('hands the service layer an ActorContext only after an allow', async () => {
    const server = await start(auditor);
    const response = await server.inject({ method: 'GET', url: '/rfis/rfi-1/actor' });
    expect(response.json()).toEqual({ actor: { tenantId: TENANT, actorUserId: 'user-1' } });
  });

  it('answers 403 FORBIDDEN when the record is visible but the action is not granted', async () => {
    const server = await start(auditor);
    const response = await server.inject({ method: 'GET', url: '/rfis/rfi-1/create' });
    expect(response.statusCode).toBe(HTTP.forbidden);
    expect(response.json()).toMatchObject({ code: 'FORBIDDEN', status: HTTP.forbidden });
  });

  it('answers 404 NOT_FOUND when the caller may not see the record (D-04)', async () => {
    const server = await start(auditor);
    const response = await server.inject({ method: 'GET', url: '/rfis/rfi-other-project' });
    expect(response.statusCode).toBe(HTTP.notFound);
    expect(response.json()).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('answers a hidden write exactly like a missing record', async () => {
    const server = await start(auditor);
    const hidden = await server.inject({ method: 'GET', url: '/rfis/rfi-other-project/create' });
    const missing = await server.inject({ method: 'GET', url: '/rfis/does-not-exist' });
    expect(hidden.statusCode).toBe(HTTP.notFound);
    expect(missing.statusCode).toBe(HTTP.notFound);
    expect(hidden.json<{ detail: string }>().detail).toBe(
      missing.json<{ detail: string }>().detail,
    );
  });

  it('answers 404 MODULE_DISABLED for a permission of a module that is off', async () => {
    const server = await start(auditor, ['quality', 'document-control', 'tendering']);
    const response = await server.inject({ method: 'GET', url: '/rfis/rfi-1' });
    expect(response.statusCode).toBe(HTTP.notFound);
    expect(response.json()).toMatchObject({ code: 'MODULE_DISABLED' });
  });

  it('answers 401 UNAUTHORIZED when nothing attached a principal', async () => {
    const server = await start(undefined);
    const response = await server.inject({ method: 'GET', url: '/rfis/rfi-1' });
    expect(response.statusCode).toBe(HTTP.unauthorized);
    expect(response.json()).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('refuses a guarded route that has no @RequirePermission (deny by default)', async () => {
    const server = await start(auditor);
    const response = await server.inject({ method: 'GET', url: '/rfis/rfi-1/unannotated' });
    expect(response.statusCode).toBe(HTTP.forbidden);
    expect(logs.error).toHaveBeenCalled();
  });

  it('logs identifiers and the reason, never data values', async () => {
    const server = await start(auditor);
    await server.inject({ method: 'GET', url: '/rfis/rfi-1/create' });
    expect(logs.info).toHaveBeenCalledWith(
      {
        principalId: 'user-1',
        permission: 'rfi:create',
        resourceType: 'rfi',
        resourceId: 'rfi-1',
        effect: 'deny',
        visibility: 'visible',
        reason: 'NO_GRANT',
      },
      'Authorization decision',
    );
  });
});

@Controller('open')
class OpenController {
  @Public()
  @Get('ping')
  ping(): { ok: true } {
    return { ok: true };
  }

  @Get('forgotten')
  forgotten(): { ok: true } {
    return { ok: true };
  }

  @Get('rfi')
  @RequirePermission('rfi:view', resolveRfi)
  rfi(): { ok: true } {
    return { ok: true };
  }
}

/** No `@UseGuards`: the guard comes only from `AuthzModule` (APP_GUARD). */
@Module({ imports: [AuthzModule], controllers: [OpenController] })
class GlobalModule {}

async function startGlobal(principal: Principal | undefined) {
  const moduleRef = await Test.createTestingModule({ imports: [GlobalModule] })
    .useMocker((token) => {
      // The global module also asks for the database, which no route of this test reaches.
      if (token === Database) return {};
      if (token === MODULE_SWITCHES) return switchesWithOff();
      return token === getLoggerToken(PolicyGuard.name) ? logs : undefined;
    })
    .compile();
  const started = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  started.useGlobalFilters(new ProblemDetailsFilter(logger));
  started
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      const target: PrincipalRequest = request;
      if (principal) target.principal = principal;
      done();
    });
  await started.init();
  await started.getHttpAdapter().getInstance().ready();
  app = started;
  return started;
}

describe('PolicyGuard as the global guard (AuthzModule)', () => {
  it('keeps a @Public() route reachable without a session', async () => {
    const server = await startGlobal(undefined);
    const response = await server.inject({ method: 'GET', url: '/open/ping' });
    expect(response.statusCode).toBe(HTTP.ok);
  });

  it('refuses a route nobody decorated: 401 without a session', async () => {
    const server = await startGlobal(undefined);
    const response = await server.inject({ method: 'GET', url: '/open/forgotten' });
    expect(response.statusCode).toBe(HTTP.unauthorized);
    expect(response.json()).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('refuses a route nobody decorated: 403 with a session', async () => {
    const server = await startGlobal(auditor);
    const response = await server.inject({ method: 'GET', url: '/open/forgotten' });
    expect(response.statusCode).toBe(HTTP.forbidden);
  });

  it('answers 401 before any decision on a decorated route without a session', async () => {
    const server = await startGlobal(undefined);
    const response = await server.inject({ method: 'GET', url: '/open/rfi' });
    expect(response.statusCode).toBe(HTTP.unauthorized);
  });
});

describe('PolicyGuard: the stage gate', () => {
  const manager: Principal = {
    ...auditor,
    assignments: [{ roleId: 'project_manager', scope: { level: 'project', projectId: PROJECT } }],
    partyType: 'contractor',
    partyTypeId: 'main_contractor',
    hostTenant: false,
  };

  async function request(
    principal: Principal,
    stage: ProjectStage | undefined,
    path: string,
    earlyWorks = false,
  ) {
    const started = await start(principal, [], {
      stateOf: () => Promise.resolve(stage === undefined ? undefined : { stage, earlyWorks }),
    });
    return started.inject({ url: `/rfis/rfi-1${path}` });
  }

  it('refuses a write the stage does not allow, naming the resource and the stage', async () => {
    const response = await request(manager, 'design', '/create');

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({
      code: 'STAGE_GATE_CLOSED',
      params: { resource: 'rfi', stage: 'design' },
    });
  });

  it('lets the write through once the stage allows it', async () => {
    await expect(request(manager, 'construction', '/create')).resolves.toMatchObject({
      statusCode: HTTP.ok,
    });
  });

  it('lets site work through in design once early works are marked', async () => {
    await expect(request(manager, 'design', '/create', true)).resolves.toMatchObject({
      statusCode: HTTP.ok,
    });
  });

  it('never gates a read', async () => {
    await expect(request(manager, 'appointment', '')).resolves.toMatchObject({
      statusCode: HTTP.ok,
    });
  });

  it('answers 403, not the stage, to someone without the permission', async () => {
    const response = await request(auditor, 'design', '/create');

    expect(response.statusCode).toBe(HTTP.forbidden);
    expect(response.body).not.toContain('design');
  });

  it('refuses when the project cannot be found', async () => {
    await expect(request(manager, undefined, '/create')).resolves.toMatchObject({
      statusCode: HTTP.notFound,
    });
  });

  it('fails closed when no stage reader is wired', async () => {
    const started = await start(manager);

    const response = await started.inject({ url: '/rfis/rfi-1/create' });

    expect(response.statusCode).toBe(HTTP.forbidden);
  });
});

describe('a suspended party taking a copy of something', () => {
  const recordSuspendedRead = vi.fn<PrincipalSource['recordSuspendedRead']>(() =>
    Promise.resolve(),
  );
  const source: PrincipalSource = { authenticate: () => Promise.resolve(), recordSuspendedRead };

  @Controller('documents')
  class DocumentController {
    @Get(':id/download')
    @RequirePermission('document:download', resolveRfi)
    download(): { ok: true } {
      return { ok: true };
    }

    @Get(':id')
    @RequirePermission('document:view', resolveRfi)
    view(): { ok: true } {
      return { ok: true };
    }

    // A copy that leaves under a read permission says so on the route.
    @Get(':id/file')
    @TakesACopy()
    @RequirePermission('document:view', resolveRfi)
    file(): { ok: true } {
      return { ok: true };
    }

    // Of a module that can be switched off, which `document` cannot.
    @Get(':id/rfi')
    @RequirePermission('rfi:view', resolveRfi)
    rfi(): { ok: true } {
      return { ok: true };
    }
  }

  async function get(url: string, suspended: boolean, disabled: readonly string[] = []) {
    const switches = switchesWithOff(...disabled);
    const moduleRef = await Test.createTestingModule({
      controllers: [DocumentController],
      providers: [PolicyGuard, { provide: PRINCIPAL_SOURCE, useValue: source }],
    })
      .useMocker((token) => {
        if (token === MODULE_SWITCHES) return switches;
        return token === getLoggerToken(PolicyGuard.name) ? logs : undefined;
      })
      .compile();
    const started = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    started.useGlobalGuards(started.get(PolicyGuard));
    started.useGlobalFilters(new ProblemDetailsFilter(logger));
    const manager: Principal = {
      userId: 'user-1',
      tenantId: TENANT,
      orgId: ORG,
      partyType: 'contractor',
      partyTypeId: 'main_contractor',
      suspended,
      assignments: [{ roleId: 'project_manager', scope: { level: 'project', projectId: PROJECT } }],
    };
    started
      .getHttpAdapter()
      .getInstance()
      .addHook('onRequest', (request, _reply, done) => {
        (request as PrincipalRequest).principal = manager;
        done();
      });
    await started.init();
    await started.getHttpAdapter().getInstance().ready();
    app = started;
    return started.inject({ method: 'GET', url });
  }

  afterEach(() => recordSuspendedRead.mockClear());

  it('refuses a module that is off before the suspended-party path, and records nothing', async () => {
    const response = await get('/documents/rfi-1/rfi', true, [
      'document-control',
      'quality',
      'tendering',
    ]);

    expect(response.json()).toMatchObject({ code: 'MODULE_DISABLED' });
    expect(recordSuspendedRead).not.toHaveBeenCalled();
  });

  it('is allowed and recorded', async () => {
    const response = await get('/documents/rfi-1/download', true);

    expect(response.statusCode, response.body).toBe(HTTP.ok);
    expect(recordSuspendedRead).toHaveBeenCalledWith(expect.anything(), 'document:download');
  });

  it('is recorded for a route marked as taking a copy under a read permission', async () => {
    const response = await get('/documents/rfi-1/file', true);

    expect(response.statusCode, response.body).toBe(HTTP.ok);
    expect(recordSuspendedRead).toHaveBeenCalledWith(expect.anything(), 'document:view');
  });

  it.each([
    ['a plain view by a suspended party', '/documents/rfi-1', true],
    ['a download by an active party', '/documents/rfi-1/download', false],
  ])('leaves %s unrecorded', async (_label, url, suspended) => {
    expect((await get(url, suspended)).statusCode).toBe(HTTP.ok);
    expect(recordSuspendedRead).not.toHaveBeenCalled();
  });

  it('gets nothing when the record cannot be written', async () => {
    recordSuspendedRead.mockRejectedValueOnce(new Error('audit down'));

    expect((await get('/documents/rfi-1/download', true)).statusCode).toBe(500);
  });
});

describe('a route that needs a step-up', () => {
  const level = { minAcr: 'pm-password', maxAgeSeconds: 300 } as const;

  it('asks the check on a route of the caller’s own data too', async () => {
    const require = vi.fn().mockRejectedValue(new StepUpRequiredError(level));
    const server = await start(auditor, [], undefined, { require });

    const response = await server.inject({ method: 'GET', url: '/mine/sign' });

    expect(response.statusCode).toBe(HTTP.unauthorized);
    expect(require).toHaveBeenCalledWith(expect.anything(), level);
  });

  it('asks the check for that level, after the permission decision', async () => {
    const require = vi.fn().mockResolvedValue({});
    const server = await start(auditor, [], undefined, { require });

    const response = await server.inject({ method: 'GET', url: '/rfis/rfi-1/sign' });

    expect(response.statusCode).toBe(HTTP.ok);
    expect(require).toHaveBeenCalledWith(expect.anything(), level);
  });

  it('answers 401 with the level and age wanted', async () => {
    const require = vi.fn().mockRejectedValue(new StepUpRequiredError(level));
    const server = await start(auditor, [], undefined, { require });

    const response = await server.inject({ method: 'GET', url: '/rfis/rfi-1/sign' });

    expect(response.statusCode).toBe(HTTP.unauthorized);
    expect(response.json()).toMatchObject({
      code: 'STEP_UP_REQUIRED',
      params: { acr: 'pm-password', maxAge: 300 },
    });
  });

  it('tells a caller who may not see the record nothing about step-up', async () => {
    const require = vi.fn().mockRejectedValue(new StepUpRequiredError(level));
    const server = await start(auditor, [], undefined, { require });

    const response = await server.inject({ method: 'GET', url: '/rfis/rfi-other-project/sign' });

    expect(response.statusCode).toBe(HTTP.notFound);
    expect(require).not.toHaveBeenCalled();
  });

  it('refuses when nothing can check it', async () => {
    const server = await start(auditor);

    const response = await server.inject({ method: 'GET', url: '/rfis/rfi-1/sign' });

    expect(response.statusCode).toBe(HTTP.forbidden);
  });
});
