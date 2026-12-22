import { AuthzModule } from './authz.module.js';
import { Controller, Get } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AuthorisedInService } from './authorised-in-service.decorator.js';
import { Public } from './public.decorator.js';
import { RouteMarkerCheck } from './route-marker.check.js';

@Controller('clash')
class ClashingController {
  @Get()
  @AuthorisedInService()
  @Public()
  both(): string {
    return 'both';
  }
}

describe('the start-up check of route markers', () => {
  it('stops the start and names the route', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DiscoveryModule],
      controllers: [ClashingController],
      providers: [RouteMarkerCheck],
    }).compile();

    const check = moduleRef.get(RouteMarkerCheck);

    expect(() => {
      check.onApplicationBootstrap();
    }).toThrow(
      'ClashingController.both: A route its service authorises also carries a public marker.',
    );
  });
});

describe('the authorisation module', () => {
  it('runs the check', () => {
    expect(Reflect.getMetadata('providers', AuthzModule)).toContain(RouteMarkerCheck);
  });
});
