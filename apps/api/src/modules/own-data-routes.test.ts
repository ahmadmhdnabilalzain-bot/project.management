import 'reflect-metadata';
import { Body, Controller, Get, Param, Post, Query, type Type } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { findOwnDataViolations } from '../../test/support/own-data-route.rule.js';
import { RequireOwnData } from '../platform/authz/require-own-data.decorator.js';
import { ZodValidationPipe } from '../platform/http/zod-validation.pipe.js';
import { MODULES } from './registry.js';

/**
 * A route that skips the resource check may serve only the caller's own data: it lives under
 * `v1/me`, and nothing in the request can name somebody else.
 */
const controllers = MODULES.flatMap(
  (module) => (Reflect.getMetadata('controllers', module) as Type<unknown>[] | undefined) ?? [],
);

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

describe('own-data routes', () => {
  it('of_the_registry_serve_only_the_caller', () => {
    expect(controllers.flatMap(findOwnDataViolations)).toEqual([]);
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
