import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  addCustodyEventRoute,
  custodyEventRequestSchema,
  type CustodyEventRequest,
  type CustodyLog,
  listCustodyEventsRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../../platform/authz/index.js';
import { Route } from '../../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../../../platform/idempotency/index.js';
import { registerRouteResource } from '../register.access.js';
import { requestOf } from '../register.request.js';
import { CustodyService } from './custody.service.js';

const id = new ZodValidationPipe(z.uuid());

@Controller()
export class CustodyController {
  constructor(@Inject(CustodyService) private readonly custody: CustodyService) {}

  @Route(listCustodyEventsRoute)
  @RequirePermission('approved_sample:view', registerRouteResource('approved_sample:view'))
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', id) projectId: string,
    @Param('approvedSampleId', id) approvedSampleId: string,
  ): Promise<CustodyLog> {
    return this.custody.list(requestOf(request, projectId), approvedSampleId);
  }

  @Route(addCustodyEventRoute)
  @RequirePermission('approved_sample:edit', registerRouteResource('approved_sample:edit'))
  async add(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('approvedSampleId', id) approvedSampleId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER.toLowerCase()) key: string | undefined,
    @Body(new ZodValidationPipe(custodyEventRequestSchema)) body: CustodyEventRequest,
  ): Promise<CustodyLog> {
    const asked = requestOf(request, projectId);
    const answer = await this.custody.add(asked, approvedSampleId, key, body);
    reply.status(answer.status);
    if (answer.replayed) reply.header('idempotent-replayed', 'true');
    return answer.body;
  }
}
