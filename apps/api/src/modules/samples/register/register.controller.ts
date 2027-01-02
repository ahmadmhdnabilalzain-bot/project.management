import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Param,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  approvedSampleAreasRequestSchema,
  type ApprovedSampleAreasRequest,
  type ApprovedSampleDetail,
  type ApprovedSamplePage,
  approvedSampleQuerySchema,
  type ApprovedSampleQuery,
  getApprovedSampleRoute,
  getApprovedSampleChoicesRoute,
  type ApprovedSampleChoices,
  listApprovedSamplesRoute,
  saveApprovedSampleAreasRoute,
  withdrawApprovedSampleRequestSchema,
  type WithdrawApprovedSampleRequest,
  withdrawApprovedSampleRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { registerRouteResource } from './register.access.js';
import { requestOf } from './register.request.js';
import { RegisterService } from './register.service.js';

const id = new ZodValidationPipe(z.uuid());

const etagged = (reply: FastifyReply, sample: ApprovedSampleDetail): ApprovedSampleDetail => {
  reply.header('etag', formatRowVersionEtag(sample.rowVersion));
  return sample;
};

@Controller()
export class RegisterController {
  constructor(@Inject(RegisterService) private readonly register: RegisterService) {}

  @Route(getApprovedSampleChoicesRoute)
  @RequirePermission('approved_sample:view', registerRouteResource('approved_sample:view'))
  choices(
    @Req() request: FastifyRequest,
    @Param('projectId', id) projectId: string,
  ): Promise<ApprovedSampleChoices> {
    return this.register.choices(requestOf(request, projectId));
  }

  @Route(listApprovedSamplesRoute)
  @RequirePermission('approved_sample:view', registerRouteResource('approved_sample:view'))
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', id) projectId: string,
    @Query(new ZodValidationPipe(approvedSampleQuerySchema)) query: ApprovedSampleQuery,
  ): Promise<ApprovedSamplePage> {
    return this.register.list(requestOf(request, projectId), query);
  }

  @Route(getApprovedSampleRoute)
  @RequirePermission('approved_sample:view', registerRouteResource('approved_sample:view'))
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('approvedSampleId', id) approvedSampleId: string,
  ): Promise<ApprovedSampleDetail> {
    const asked = requestOf(request, projectId);
    return etagged(reply, await this.register.get(asked, approvedSampleId));
  }

  @Route(withdrawApprovedSampleRoute)
  @HttpCode(200)
  @RequirePermission('approved_sample:withdraw', registerRouteResource('approved_sample:withdraw'))
  async withdraw(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('approvedSampleId', id) approvedSampleId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(withdrawApprovedSampleRequestSchema))
    body: WithdrawApprovedSampleRequest,
  ): Promise<ApprovedSampleDetail> {
    const target = { id: approvedSampleId, version: parseIfMatch(ifMatch) };
    const asked = requestOf(request, projectId);
    return etagged(reply, await this.register.withdraw(asked, target, body));
  }

  @Route(saveApprovedSampleAreasRoute)
  @RequirePermission('approved_sample:edit', registerRouteResource('approved_sample:edit'))
  async saveAreas(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('approvedSampleId', id) approvedSampleId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(approvedSampleAreasRequestSchema)) body: ApprovedSampleAreasRequest,
  ): Promise<ApprovedSampleDetail> {
    const target = { id: approvedSampleId, version: parseIfMatch(ifMatch) };
    const asked = requestOf(request, projectId);
    return etagged(reply, await this.register.saveAreas(asked, target, body));
  }
}
