import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  PROBLEM_CODES,
  type SendFromList,
  sendFromListSchema,
  type SendTransmittal,
  sendTransmittalFromListRoute,
  sendTransmittalRoute,
  sendTransmittalSchema,
  type TransmittalChoices,
  type TransmittalChoicesQuery,
  transmittalChoicesQuerySchema,
  getTransmittalChoicesRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import type { IdempotencyResult } from '../../../platform/idempotency/index.js';
import { recordRouteResource } from '../route-resource.js';
import { transmittalAccess } from './transmittal.access.js';
import { TransmittalChoicesReader } from './transmittal.choices.js';
import { type TransmittalSeat, TransmittalSender } from './transmittal.sender.js';

const idPipe = new ZodValidationPipe(z.uuid());

function seatOf(request: FastifyRequest, projectId: string): TransmittalSeat {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  if (principal === undefined || scope === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  const { tenantId, userId, orgId } = principal;
  return {
    tenantId,
    userId,
    orgId,
    projectId,
    scope,
    suspended: principal.suspended === true,
    access: transmittalAccess(principal, projectId),
  };
}

const keyOf = (request: FastifyRequest): string | undefined => {
  const key = request.headers['idempotency-key'];
  return typeof key === 'string' ? key : undefined;
};

function answer(reply: FastifyReply, { response, replayed }: IdempotencyResult): unknown {
  reply.status(response.status);
  reply.headers(response.headers);
  if (replayed) reply.header('idempotent-replayed', 'true');
  return response.body;
}

@Controller()
export class TransmittalSendController {
  constructor(
    @Inject(TransmittalSender) private readonly sender: TransmittalSender,
    @Inject(TransmittalChoicesReader) private readonly offered: TransmittalChoicesReader,
  ) {}

  @Route(getTransmittalChoicesRoute)
  @RequirePermission('transmittal:send', recordRouteResource('transmittal:send'))
  choices(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(transmittalChoicesQuerySchema)) query: TransmittalChoicesQuery,
  ): Promise<TransmittalChoices> {
    return this.offered.read(seatOf(request, projectId), query.q);
  }

  @Route(sendTransmittalRoute)
  @RequirePermission('transmittal:send', recordRouteResource('transmittal:send'))
  async send(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(sendTransmittalSchema)) body: SendTransmittal,
  ): Promise<unknown> {
    const sent = { keyHeader: keyOf(request), routeTemplate: sendTransmittalRoute.path };
    return answer(reply, await this.sender.send(seatOf(request, projectId), sent, body));
  }

  @Route(sendTransmittalFromListRoute)
  @RequirePermission('transmittal:send', recordRouteResource('transmittal:send'))
  async sendFromList(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(sendFromListSchema)) body: SendFromList,
  ): Promise<unknown> {
    const sent = { keyHeader: keyOf(request), routeTemplate: sendTransmittalFromListRoute.path };
    return answer(reply, await this.sender.sendFromList(seatOf(request, projectId), sent, body));
  }
}
