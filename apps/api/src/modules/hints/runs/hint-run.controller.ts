import { Body, Controller, HttpCode, Inject, Param, Query, Req } from '@nestjs/common';
import {
  getHintRoute,
  getHintRunRoute,
  type Hint,
  type HintList,
  type HintRun,
  type HintRunList,
  listHintsQuerySchema,
  listHintsRoute,
  type ListHintsQuery,
  PROBLEM_CODES,
  requestHintRunsRoute,
  requestHintRunsSchema,
  type RequestHintRuns,
} from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, RequirePermission } from '../../../platform/authz/index.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { hintAccess, hintRouteResource } from '../hints.resources.js';
import type { HintCaller } from './hint-reading.js';
import { HintRunService } from './hint-run.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

export function callerOf(request: FastifyRequest, projectId: string): HintCaller {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  const { tenantId, userId, orgId } = principal;
  return { tenantId, userId, orgId, access: hintAccess(principal, projectId) };
}

@Controller()
export class HintRunController {
  constructor(@Inject(HintRunService) private readonly runs: HintRunService) {}

  @Route(requestHintRunsRoute)
  @HttpCode(200)
  @RequirePermission('ai_hint:request', hintRouteResource('ai_hint:request'))
  async request(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Body(new ZodValidationPipe(requestHintRunsSchema)) body: RequestHintRuns,
  ): Promise<HintRunList> {
    const caller = callerOf(request, projectId);
    return { data: await this.runs.request(caller, projectId, revisionId, body.mode) };
  }

  @Route(getHintRunRoute)
  @RequirePermission('ai_hint:view', hintRouteResource('ai_hint:view'))
  async getRun(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('runId', idPipe) runId: string,
  ): Promise<HintRun> {
    return this.runs.run(callerOf(request, projectId), projectId, runId);
  }

  @Route(listHintsRoute)
  @RequirePermission('ai_hint:view', hintRouteResource('ai_hint:view'))
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listHintsQuerySchema)) query: ListHintsQuery,
  ): Promise<HintList> {
    const caller = callerOf(request, projectId);
    return { data: await this.runs.list(caller, projectId, query.submittalRevisionId) };
  }

  @Route(getHintRoute)
  @RequirePermission('ai_hint:view', hintRouteResource('ai_hint:view'))
  async get(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('hintId', idPipe) hintId: string,
  ): Promise<Hint> {
    return this.runs.hint(callerOf(request, projectId), projectId, hintId);
  }
}
