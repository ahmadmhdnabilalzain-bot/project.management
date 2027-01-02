import { Body, Controller, Headers, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import {
  createSubmissionPlanItemRoute,
  type CreateSubmissionPlanItem,
  createSubmissionPlanItemSchema,
  getSubmissionPlanChoicesRoute,
  importSubmissionPlanRoute,
  type ImportSubmissionPlan,
  importSubmissionPlanSchema,
  listSubmissionPlanRoute,
  saveSubmissionPlanItemRoute,
  type SaveSubmissionPlanItem,
  saveSubmissionPlanItemSchema,
  type SubmissionPlan,
  type SubmissionPlanChoices,
  type SubmissionPlanImport,
  type SubmissionPlanItem,
  withdrawSubmissionPlanItemRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission, getRequestPrincipal } from '../../../platform/authz/index.js';
import { formatRowVersionEtag } from '../../../platform/concurrency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { submittalRouteResource } from '../submittals/submittal.resource.js';
import { planCaller } from './submission-plan.access.js';
import { SubmissionPlanService, type PlanTarget } from './submission-plan.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const view = 'submission_plan:view';
const edit = 'submission_plan:edit';

function targetOf(request: FastifyRequest, projectId: string): PlanTarget {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) throw new Error('A guarded route has no principal.');
  return { caller: planCaller(principal, projectId), projectId };
}

const tagged = (reply: FastifyReply, item: SubmissionPlanItem): SubmissionPlanItem => {
  void reply.header('etag', formatRowVersionEtag(item.rowVersion));
  return item;
};

@Controller()
export class SubmissionPlanController {
  constructor(@Inject(SubmissionPlanService) private readonly plan: SubmissionPlanService) {}

  @Route(listSubmissionPlanRoute)
  @RequirePermission(view, submittalRouteResource(view))
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<SubmissionPlan> {
    return this.plan.list(targetOf(request, projectId));
  }

  @Route(getSubmissionPlanChoicesRoute)
  @RequirePermission(edit, submittalRouteResource(edit))
  choices(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<SubmissionPlanChoices> {
    return this.plan.choices(targetOf(request, projectId));
  }

  @Route(createSubmissionPlanItemRoute)
  @RequirePermission(edit, submittalRouteResource(edit))
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createSubmissionPlanItemSchema)) body: CreateSubmissionPlanItem,
  ): Promise<SubmissionPlanItem> {
    return tagged(reply, await this.plan.create(targetOf(request, projectId), body));
  }

  @Route(saveSubmissionPlanItemRoute)
  @RequirePermission(edit, submittalRouteResource(edit))
  async save(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('itemId', idPipe) itemId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(saveSubmissionPlanItemSchema)) body: SaveSubmissionPlanItem,
  ): Promise<SubmissionPlanItem> {
    const target = targetOf(request, projectId);
    return tagged(reply, await this.plan.save(target, itemId, body, ifMatch));
  }

  @Route(withdrawSubmissionPlanItemRoute)
  @RequirePermission(edit, submittalRouteResource(edit))
  @HttpCode(200)
  async withdraw(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('itemId', idPipe) itemId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<SubmissionPlanItem> {
    return tagged(reply, await this.plan.withdraw(targetOf(request, projectId), itemId, ifMatch));
  }

  @Route(importSubmissionPlanRoute)
  @RequirePermission(edit, submittalRouteResource(edit))
  @HttpCode(200)
  import(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(importSubmissionPlanSchema)) body: ImportSubmissionPlan,
  ): Promise<SubmissionPlanImport> {
    return this.plan.import(targetOf(request, projectId), body.csv);
  }
}
