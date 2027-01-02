import { Body, Controller, Headers, HttpCode, Inject, Param, Req } from '@nestjs/common';
import {
  type AddBaselineItem,
  addBaselineItemRoute,
  addBaselineItemSchema,
  type BaselineSetDetail,
  type BaselineSets,
  type CreateBaselineSet,
  createBaselineSetRoute,
  createBaselineSetSchema,
  freezeBaselineSetRoute,
  listBaselineSetsRoute,
  readBaselineSetRoute,
  removeBaselineItemRoute,
} from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, RequirePermission } from '../../../platform/authz/index.js';
import { parseIfMatch } from '../../../platform/concurrency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { registerResource } from '../register/drawing.resource.js';
import { assertMayMaintainIndex } from '../spec-sections/spec-section.maintainers.js';
import { contextOf } from '../submittals/submittal.controller.js';
import { type BaselineCaller, BaselineService } from './baseline.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/**
 * HTTP transport of the baseline sets. Every company on the project reads them; the client's side
 * and its consultants keep them (CR-6), never a contractor, who is reviewed against them.
 */
@Controller()
export class BaselineController {
  constructor(@Inject(BaselineService) private readonly baselines: BaselineService) {}

  @Route(listBaselineSetsRoute)
  @RequirePermission('drawing:view', registerResource)
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<BaselineSets> {
    return this.baselines.list(callerOf(request, projectId));
  }

  @Route(readBaselineSetRoute)
  @RequirePermission('drawing:view', registerResource)
  read(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('setId', idPipe) setId: string,
  ): Promise<BaselineSetDetail> {
    return this.baselines.read(callerOf(request, projectId), setId);
  }

  @Route(createBaselineSetRoute)
  @RequirePermission('drawing:manage_register', registerResource)
  create(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createBaselineSetSchema)) body: CreateBaselineSet,
  ): Promise<BaselineSetDetail> {
    return this.baselines.create(maintainerOf(request, projectId), body);
  }

  @Route(addBaselineItemRoute)
  @RequirePermission('drawing:manage_register', registerResource)
  @HttpCode(200)
  add(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('setId', idPipe) setId: string,
    @Body(new ZodValidationPipe(addBaselineItemSchema)) body: AddBaselineItem,
  ): Promise<BaselineSetDetail> {
    return this.baselines.addItem(maintainerOf(request, projectId), setId, body);
  }

  @Route(removeBaselineItemRoute)
  @RequirePermission('drawing:manage_register', registerResource)
  remove(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('setId', idPipe) setId: string,
    @Param('itemId', idPipe) itemId: string,
  ): Promise<BaselineSetDetail> {
    return this.baselines.removeItem(maintainerOf(request, projectId), setId, itemId);
  }

  @Route(freezeBaselineSetRoute)
  @RequirePermission('drawing:manage_register', registerResource)
  @HttpCode(200)
  freeze(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('setId', idPipe) setId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<BaselineSetDetail> {
    const readAt = parseIfMatch(ifMatch);
    return this.baselines.freeze(maintainerOf(request, projectId), setId, readAt);
  }
}

const callerOf = (request: FastifyRequest, projectId: string): BaselineCaller => ({
  caller: contextOf(request, projectId).caller,
  projectId,
});

function maintainerOf(request: FastifyRequest, projectId: string): BaselineCaller {
  assertMayMaintainIndex(getRequestPrincipal(request));
  return callerOf(request, projectId);
}
