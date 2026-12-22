import { Controller, Get, Module, SetMetadata } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { getLoggerToken, type PinoLogger } from 'nestjs-pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import { HealthController } from '../../modules/health/health.controller.js';
import { OpenApiController } from '../../modules/openapi/openapi.controller.js';
import { ProblemDetailsFilter } from '../http/problem-details.filter.js';
import { switchesWithOff } from '../../../test/support/module-switches.js';
import { MODULE_SWITCHES } from '../modules/module-switches.token.js';
import { PolicyGuard } from './policy.guard.js';
import { IS_PUBLIC_KEY, Public } from './public.decorator.js';
import { RequireStepUp } from './step-up.js';

const PUBLIC_CONTROLLERS = [HealthController, OpenApiController];
/** Handlers of those controllers that must stay behind sign-in. */
const GUARDED_HANDLERS: ReadonlySet<string> = new Set(['getHealthDetails']);
const STATUS_OK = 200;
const STATUS_UNAUTHORIZED = 401;

// SetMetadata on a method stores the flag on the handler function itself.
const publicMetadata = (target: object): unknown =>
  Reflect.getMetadata(IS_PUBLIC_KEY, target) as unknown;

describe('@Public() is method-only', () => {
  it.each(PUBLIC_CONTROLLERS.map((controller) => [controller.name, controller] as const))(
    '%s carries no class-level public metadata',
    (_name, controller) => {
      expect(publicMetadata(controller)).toBeUndefined();
    },
  );

  it.each(PUBLIC_CONTROLLERS.map((controller) => [controller.name, controller] as const))(
    '%s marks each public handler individually, and only those',
    (_name, controller) => {
      const handlers = Object.getOwnPropertyNames(controller.prototype).filter(
        (name) => name !== 'constructor',
      );
      expect(handlers.length).toBeGreaterThan(0);
      expect(
        handlers.map((name) =>
          publicMetadata(
            Object.getOwnPropertyDescriptor(controller.prototype, name)?.value as object,
          ),
        ),
      ).toEqual(handlers.map((name) => (GUARDED_HANDLERS.has(name) ? undefined : true)));
    },
  );

  it('is rejected by the type checker when applied to a class', () => {
    // @ts-expect-error Public() is a MethodDecorator: applying it to a class must not compile.
    @Public()
    class Misuse {}
    expect(Misuse).toBeDefined();
  });
});

@Controller('mixed')
class MixedController {
  @Public()
  @Get('open')
  open(): { ok: true } {
    return { ok: true };
  }

  @Get('added-later')
  addedLater(): { ok: true } {
    return { ok: true };
  }
}

@Module({
  controllers: [MixedController],
  providers: [PolicyGuard, { provide: APP_GUARD, useExisting: PolicyGuard }],
})
class MixedModule {}

describe('a handler added next to a public one', () => {
  let app: NestFastifyApplication | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('stays guarded while the public one stays open', async () => {
    const logs = { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() };
    const moduleRef = await Test.createTestingModule({ imports: [MixedModule] })
      .useMocker((token) => {
        if (token === MODULE_SWITCHES) return switchesWithOff();
        return token === getLoggerToken(PolicyGuard.name) ? logs : undefined;
      })
      .compile();
    const started = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    started.useGlobalFilters(new ProblemDetailsFilter(createStub<PinoLogger>(logs)));
    await started.init();
    await started.getHttpAdapter().getInstance().ready();
    app = started;

    const open = await started.inject({ method: 'GET', url: '/mixed/open' });
    const added = await started.inject({ method: 'GET', url: '/mixed/added-later' });

    expect(open.statusCode).toBe(STATUS_OK);
    expect(added.statusCode).toBe(STATUS_UNAUTHORIZED);
  });
});

// A cast or a hand-written SetMetadata bypasses the MethodDecorator type, so the guard
// itself must ignore class-level metadata.
@Controller('class-flagged')
@SetMetadata(IS_PUBLIC_KEY, true)
class ClassFlaggedController {
  @Get('handler')
  handler(): { ok: true } {
    return { ok: true };
  }
}

@Module({
  controllers: [ClassFlaggedController],
  providers: [PolicyGuard, { provide: APP_GUARD, useExisting: PolicyGuard }],
})
class ClassFlaggedModule {}

describe('class-level public metadata set by hand', () => {
  it('does not open the handlers of the controller', async () => {
    const logs = { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() };
    const moduleRef = await Test.createTestingModule({ imports: [ClassFlaggedModule] })
      .useMocker((token) => {
        if (token === MODULE_SWITCHES) return switchesWithOff();
        return token === getLoggerToken(PolicyGuard.name) ? logs : undefined;
      })
      .compile();
    const started = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    started.useGlobalFilters(new ProblemDetailsFilter(createStub<PinoLogger>(logs)));
    await started.init();
    await started.getHttpAdapter().getInstance().ready();
    try {
      const response = await started.inject({ method: 'GET', url: '/class-flagged/handler' });
      expect(response.statusCode).toBe(STATUS_UNAUTHORIZED);
    } finally {
      await started.close();
    }
  });
});

describe('@Public() and @RequireStepUp() together', () => {
  // The guard lets a public route through before it looks at any level, so the pair is a mistake.
  const level = { minAcr: 'pm-password', maxAgeSeconds: 300 } as const;

  it.each<[string, MethodDecorator, MethodDecorator]>([
    ['@Public() written first', Public(), RequireStepUp(level)],
    ['@Public() written last', RequireStepUp(level), Public()],
  ])('is refused when the class is defined (%s)', (_order, first, second) => {
    const define = () => {
      class Refused {
        @first
        @second
        handler(): boolean {
          return true;
        }
      }
      return Refused;
    };

    expect(define).toThrow('@Public and @RequireStepUp');
  });
});
