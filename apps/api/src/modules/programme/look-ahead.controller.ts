/** HTTP transport of the look-ahead. */
import { Controller, Inject, Param, Query, Req } from '@nestjs/common';
import {
  getLookAheadRoute,
  type LookAhead,
  type LookAheadQuery,
  lookAheadQuerySchema,
} from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, RequirePermission } from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { planResource } from '../progress/plan.resource.js';
import { LookAheadService } from './look-ahead.service.js';
import { callerOf, partyScope } from './programme.caller.js';

@Controller()
export class LookAheadController {
  constructor(
    @Inject(LookAheadService) private readonly service: LookAheadService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(getLookAheadRoute)
  @RequirePermission('look_ahead:view', planResource)
  async get(
    @Req() request: FastifyRequest,
    @Param('projectId', new ZodValidationPipe(z.uuid())) projectId: string,
    @Query(new ZodValidationPipe(lookAheadQuerySchema)) query: LookAheadQuery,
  ): Promise<LookAhead> {
    const caller = callerOf(request);
    const principal = getRequestPrincipal(request);
    // `callerOf` has refused a request without one.
    if (principal === undefined) throw new Error('An authenticated request has a principal.');
    return this.database.withScope(partyScope(caller, projectId), (tx) =>
      this.service.get(tx, caller, { principal, projectId }, Number(query.weeks)),
    );
  }
}
