import 'reflect-metadata';
import { Controller, Get, Post } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { routeTemplatesOf } from './disabled-routes.js';

class BaseController {
  @Get('inherited')
  inherited(): void {
    return;
  }

  @Get('old')
  replaced(): void {
    return;
  }
}

@Controller('things')
class ThingsController extends BaseController {
  @Post()
  create(): void {
    return;
  }

  @Get('new')
  override replaced(): void {
    return;
  }
}

describe('routeTemplatesOf', () => {
  it('covers inherited handlers, and an override wins over its base', () => {
    const paths = routeTemplatesOf(ThingsController).map(({ path }) => path);

    expect(paths.sort()).toEqual(['/things', '/things/inherited', '/things/new']);
  });
});
