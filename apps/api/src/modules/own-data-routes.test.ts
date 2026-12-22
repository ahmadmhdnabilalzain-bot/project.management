import 'reflect-metadata';
import {
  Body,
  Controller,
  createParamDecorator,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { findOwnDataViolations } from '../../test/support/own-data-route.rule.js';
import { RequireOwnData } from '../platform/authz/require-own-data.decorator.js';
import { ZodValidationPipe } from '../platform/http/zod-validation.pipe.js';
import { AuthController } from './auth-session/auth.controller.js';
import { CurrentPrincipal } from '../platform/authz/current-principal.decorator.js';
import { allControllers as controllers } from '../../test/support/all-controllers.js';

/**
 * A route that skips the resource check may serve only the caller's own data: it lives under
 * `v1/me`, and nothing in the request can name somebody else.
 */
const Anything = createParamDecorator(() => 'x');
const limit = new ZodValidationPipe(z.strictObject({ limit: z.coerce.number() }));
const someoneElse = new ZodValidationPipe(z.strictObject({ recipientUserId: z.uuid() }));
const id = new ZodValidationPipe(z.uuid());

@Controller('v1/me/things')
class Fine {
  @Post(':thingId/read')
  @RequireOwnData('notification:view')
  read(@Param('thingId', id) _thingId: string, @Query(limit) _query: unknown): string {
    return 'served';
  }
}

@Controller('v1/things')
class NotMine {
  @Get()
  @RequireOwnData('notification:view')
  list(): string {
    return 'served';
  }
}

@Controller('v1/me')
class NamesSomeone {
  @Get('users/:userId/things')
  @RequireOwnData('notification:view')
  byPath(): string {
    return 'served';
  }

  @Get('by-query')
  @RequireOwnData('notification:view')
  byQuery(@Query('organisationId') _organisationId: string): string {
    return 'served';
  }

  @Post('by-body')
  @RequireOwnData('notification:view')
  byBody(@Body(someoneElse) _body: unknown): string {
    return 'served';
  }

  @Post('unchecked')
  @RequireOwnData('notification:view')
  unchecked(@Body() _body: unknown): string {
    return 'served';
  }
}

@Controller('v1/me')
class ReadsTheRequest {
  @Get('by-request')
  @RequireOwnData('notification:view')
  byRequest(@Req() _request: unknown): string {
    return 'served';
  }

  @Get('by-header')
  @RequireOwnData('notification:view')
  byHeader(@Headers('x-as') _as: string): string {
    return 'served';
  }

  @Get('people/:personId')
  @RequireOwnData('notification:view')
  byPerson(@Param('personId', id) _person: string): string {
    return 'served';
  }

  @Get('by-decorator')
  @RequireOwnData('notification:view')
  byDecorator(@Anything() _value: unknown): string {
    return 'served';
  }

  @Get('by-principal')
  @RequireOwnData('notification:view')
  byPrincipal(@CurrentPrincipal() _principal: unknown): string {
    return 'served';
  }
}

describe('own-data routes', () => {
  it('include_the_controllers_of_dynamic_modules', () => {
    expect(controllers).toContain(AuthController);
  });

  it('refuses_the_raw_request_headers_people_and_unknown_decorators', () => {
    expect(findOwnDataViolations(ReadsTheRequest).sort()).toEqual([
      'ReadsTheRequest.byDecorator: reads the request through an unknown decorator',
      'ReadsTheRequest.byHeader: reads the headers',
      'ReadsTheRequest.byPerson: takes personId',
      'ReadsTheRequest.byRequest: reads the raw request',
    ]);
  });

  it('of_the_registry_serve_only_the_caller', () => {
    expect(controllers.flatMap(findOwnDataViolations)).toEqual([]);
  });

  it('excepts_one_route_and_one_field_from_the_names_it_refuses', () => {
    const body = new ZodValidationPipe(
      z.strictObject({ organisationId: z.uuid(), recipientUserId: z.uuid() }),
    );
    @Controller('v1/me')
    class NotificationController {
      @Post('read-all')
      @RequireOwnData('notification:view')
      markAllRead(@Body(body) _body: unknown): string {
        return 'served';
      }

      @Post('other')
      @RequireOwnData('notification:view')
      other(@Body(body) _body: unknown): string {
        return 'served';
      }
    }

    expect(findOwnDataViolations(NotificationController).sort()).toEqual([
      'NotificationController.markAllRead: takes recipientUserId',
      'NotificationController.other: takes organisationId',
      'NotificationController.other: takes recipientUserId',
    ]);
  });

  it('accepts_a_me_route_with_checked_input', () => {
    expect(findOwnDataViolations(Fine)).toEqual([]);
  });

  it('refuses_a_route_outside_me', () => {
    expect(findOwnDataViolations(NotMine)).toEqual(['NotMine.list: not under v1/me']);
  });

  it('refuses_input_that_names_someone_and_input_it_cannot_read', () => {
    expect(findOwnDataViolations(NamesSomeone).sort()).toEqual([
      'NamesSomeone.byBody: takes recipientUserId',
      'NamesSomeone.byPath: takes userId',
      'NamesSomeone.byQuery: takes organisationId',
      'NamesSomeone.unchecked: input without a schema',
    ]);
  });
});
