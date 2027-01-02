import { Controller, HttpCode, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  acknowledgeTransmittalRoute,
  getTransmittalRoute,
  type ListTransmittalsQuery,
  listTransmittalsQuerySchema,
  listTransmittalsRoute,
  PROBLEM_CODES,
  type TransmittalDetail,
  type TransmittalList,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, RequirePermission } from '../../../platform/authz/index.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { instantList, listScope } from '../../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { recordRouteResource } from '../route-resource.js';
import { transmittalAccess } from './transmittal.access.js';
import { type TransmittalReader, TransmittalService } from './transmittal.service.js';

const CURSOR = instantList('transmittals', 'createdAt desc,id desc');
const idPipe = new ZodValidationPipe(z.uuid());

function readerOf(request: FastifyRequest, projectId: string): TransmittalReader {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  const { tenantId, userId, orgId } = principal;
  return {
    tenantId,
    userId,
    orgId,
    suspended: principal.suspended === true,
    projectId,
    access: transmittalAccess(principal, projectId),
  };
}

/** `Link: rel="next"` (conventions 2.2), keeping the filters of this request. */
function nextLink(projectId: string, query: ListTransmittalsQuery, cursor: string): string {
  const params = new URLSearchParams(
    Object.entries({ ...query, cursor }).map(([key, value]) => [key, String(value)]),
  );
  const path = listTransmittalsRoute.path.replace('{projectId}', projectId);
  return `</api${path}?${params.toString()}>; rel="next"`;
}

@Controller()
export class TransmittalController {
  constructor(
    @Inject(TransmittalService) private readonly transmittals: TransmittalService,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(listTransmittalsRoute)
  @RequirePermission('transmittal:view', recordRouteResource('transmittal:view'))
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listTransmittalsQuerySchema)) query: ListTransmittalsQuery,
  ): Promise<TransmittalList> {
    const reader = readerOf(request, projectId);
    const scope = listScope(reader.tenantId, { ...query, projectId });
    const { cursor } = query;
    const after = cursor === undefined ? undefined : this.cursors.decode(CURSOR, scope, cursor);
    const page = await this.transmittals.list(reader, query, after);
    const nextCursor = page.next === null ? null : this.cursors.encode(CURSOR, scope, page.next);
    if (nextCursor !== null) reply.header('link', nextLink(projectId, query, nextCursor));
    return { data: page.items, page: { limit: query.limit, nextCursor } };
  }

  @Route(getTransmittalRoute)
  @RequirePermission('transmittal:view', recordRouteResource('transmittal:view'))
  get(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('transmittalId', idPipe) id: string,
  ): Promise<TransmittalDetail> {
    return this.transmittals.get(readerOf(request, projectId), id);
  }

  @Route(acknowledgeTransmittalRoute)
  @HttpCode(200)
  @RequirePermission('transmittal:acknowledge', recordRouteResource('transmittal:acknowledge'))
  acknowledge(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('transmittalId', idPipe) id: string,
  ): Promise<TransmittalDetail> {
    return this.transmittals.acknowledge(readerOf(request, projectId), id);
  }
}
