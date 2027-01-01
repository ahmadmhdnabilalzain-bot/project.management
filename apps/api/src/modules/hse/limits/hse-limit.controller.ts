import {
  type HseLimitList,
  listHseLimitsRoute,
  putHseLimitsRoute,
  putOwnHseLimitsRoute,
  putHseLimitsSchema,
  type PutHseLimits,
} from '@pm/contracts';
import { Body, Controller, Inject, Param, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { Database } from '../../../platform/database/database.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { permitForbidden } from '../permits/permit.errors.js';
import { permitRoute } from '../permits/permit.resource.js';
import { HseLimitService } from './hse-limit.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

@Controller()
export class HseLimitController {
  constructor(
    @Inject(HseLimitService) private readonly service: HseLimitService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listHseLimitsRoute)
  @RequirePermission('ptw:view', permitRoute('ptw:view'))
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<HseLimitList> {
    const { principal, scope } = this.callerOf(request);
    return this.database.withScope(scope, (tx) => this.service.list(tx, principal, projectId));
  }

  @Route(putHseLimitsRoute)
  @RequirePermission('ptw:suspend', permitRoute('ptw:suspend'))
  put(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(putHseLimitsSchema)) body: PutHseLimits,
  ): Promise<HseLimitList> {
    const { principal, scope } = this.callerOf(request);
    return this.database.withScope(scope, (tx) => this.service.put(tx, principal, projectId, body));
  }

  @Route(putOwnHseLimitsRoute)
  @RequirePermission('ptw:authorise', permitRoute('ptw:authorise'))
  putOwn(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(putHseLimitsSchema)) body: PutHseLimits,
  ): Promise<HseLimitList> {
    const { principal, scope } = this.callerOf(request);
    return this.database.withScope(scope, (tx) =>
      this.service.putOwn(tx, principal, projectId, body),
    );
  }

  private callerOf(request: FastifyRequest) {
    const principal = getRequestPrincipal(request);
    const scope = getRequestScope(request);
    // The guard answers 401 first; this only protects a route wired without it.
    if (principal === undefined || scope === undefined) throw permitForbidden();
    return { principal, scope };
  }
}
