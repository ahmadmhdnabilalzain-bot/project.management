import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  acknowledgeCorrespondenceRoute,
  closeCorrespondenceRoute,
  type CorrespondenceDetail,
  type CorrespondenceListResponse,
  type CorrespondenceParties,
  createCorrespondenceRequestSchema,
  createCorrespondenceRoute,
  type CreateCorrespondenceRequest,
  getCorrespondenceRoute,
  listCorrespondencePartiesRoute,
  listCorrespondenceQuerySchema,
  listCorrespondenceRoute,
  type ListCorrespondenceQuery,
  PROBLEM_CODES,
  removeCorrespondenceFileRoute,
  sendCorrespondenceRoute,
  stateCorrespondenceEffectRequestSchema,
  stateCorrespondenceEffectRoute,
  type StateCorrespondenceEffectRequest,
  updateCorrespondenceRequestSchema,
  updateCorrespondenceRoute,
  type UpdateCorrespondenceRequest,
  voidCorrespondenceRequestSchema,
  voidCorrespondenceRoute,
  type VoidCorrespondenceRequest,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { type Clock } from '../../../platform/events/clock.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { instantList, listScope } from '../../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../../platform/idempotency/index.js';
import { RetiredObjects } from '../../attachments/retired-objects.js';
import { correspondenceAccess } from './correspondence.access.js';
import { CorrespondenceCommands } from './correspondence.commands.js';
import { CorrespondenceReader } from './correspondence.reader.js';
import { toCorrespondenceDetail, toCorrespondenceResponse } from './correspondence.mapper.js';
import { correspondenceRouteResource } from './correspondence.resource.js';
import { type CorrespondenceCommand, CorrespondenceService } from './correspondence.service.js';

export const CORRESPONDENCE_CLOCK = Symbol('CORRESPONDENCE_CLOCK');

const CURSOR = instantList('correspondence', 'createdAt desc,id desc');
const idPipe = new ZodValidationPipe(z.uuid());

function contextOf(request: FastifyRequest, projectId: string) {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  const { tenantId, userId, orgId } = principal;
  return {
    caller: { tenantId, userId, orgId },
    access: correspondenceAccess(principal, projectId),
    projectId,
  };
}

function scopeOf(request: FastifyRequest) {
  const scope = getRequestScope(request);
  if (scope === undefined) throw new Error('A project route has no request scope.');
  return scope;
}

/** `Link: rel="next"` (conventions 2.2), keeping the filters of this request. */
function nextLink(projectId: string, query: ListCorrespondenceQuery, cursor: string): string {
  const params = new URLSearchParams(
    Object.entries({ ...query, cursor }).map(([key, value]) => [key, String(value)]),
  );
  return `</api${listCorrespondenceRoute.path.replace('{projectId}', projectId)}?${params.toString()}>; rel="next"`;
}

@Controller()
export class CorrespondenceController {
  constructor(
    @Inject(CorrespondenceService) private readonly service: CorrespondenceService,
    @Inject(CorrespondenceReader) private readonly reader: CorrespondenceReader,
    @Inject(CorrespondenceCommands) private readonly commands: CorrespondenceCommands,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
    @Inject(CORRESPONDENCE_CLOCK) private readonly clock: Clock,
    @Inject(RetiredObjects) private readonly objects: RetiredObjects,
  ) {}

  @Route(createCorrespondenceRoute)
  @RequirePermission('correspondence:create', correspondenceRouteResource('correspondence:create'))
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Body(new ZodValidationPipe(createCorrespondenceRequestSchema))
    body: CreateCorrespondenceRequest,
  ): Promise<CorrespondenceDetail> {
    const answer = await this.commands.create({
      ...contextOf(request, projectId),
      scope: scopeOf(request),
      keyHeader,
      body,
    });
    reply.status(answer.status).headers(answer.headers);
    return answer.body;
  }

  @Route(listCorrespondenceRoute)
  @RequirePermission('correspondence:view', correspondenceRouteResource('correspondence:view'))
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listCorrespondenceQuerySchema)) query: ListCorrespondenceQuery,
  ): Promise<CorrespondenceListResponse> {
    const { caller, access } = contextOf(request, projectId);
    const { cursor } = query;
    const scope = listScope(caller.tenantId, { ...query, projectId });
    const after = cursor === undefined ? undefined : this.cursors.decode(CURSOR, scope, cursor);
    const page = await this.reader.list(caller, projectId, access, query, after);
    const nextCursor = page.next === null ? null : this.cursors.encode(CURSOR, scope, page.next);
    if (nextCursor !== null) reply.header('link', nextLink(projectId, query, nextCursor));
    const viewer = { access, now: this.clock.now() };
    return {
      data: page.items.map((record) => toCorrespondenceResponse(record, viewer)),
      page: { limit: query.limit, nextCursor },
    };
  }

  @Route(listCorrespondencePartiesRoute)
  @RequirePermission('correspondence:create', correspondenceRouteResource('correspondence:create'))
  parties(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<CorrespondenceParties> {
    return this.reader.parties(contextOf(request, projectId).caller, projectId);
  }

  @Route(getCorrespondenceRoute)
  @RequirePermission('correspondence:view', correspondenceRouteResource('correspondence:view'))
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('correspondenceId', idPipe) id: string,
  ): Promise<CorrespondenceDetail> {
    const context = contextOf(request, projectId);
    const thread = await this.reader.get({ ...context, id });
    reply.header('etag', formatRowVersionEtag(thread.record.rowVersion));
    return toCorrespondenceDetail(thread, { access: context.access, now: this.clock.now() });
  }

  @Route(updateCorrespondenceRoute)
  @RequirePermission('correspondence:edit', correspondenceRouteResource('correspondence:edit'))
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('correspondenceId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateCorrespondenceRequestSchema))
    body: UpdateCorrespondenceRequest,
  ): Promise<CorrespondenceDetail> {
    const context = contextOf(request, projectId);
    const thread = await this.service.update({ ...context, id }, parseIfMatch(ifMatch), body);
    reply.header('etag', formatRowVersionEtag(thread.record.rowVersion));
    return toCorrespondenceDetail(thread, { access: context.access, now: this.clock.now() });
  }

  @Route(removeCorrespondenceFileRoute)
  @RequirePermission('correspondence:edit', correspondenceRouteResource('correspondence:edit'))
  async removeFile(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('correspondenceId', idPipe) id: string,
    @Param('attachmentId', idPipe) attachmentId: string,
  ): Promise<void> {
    const context = contextOf(request, projectId);
    await this.objects.discard(await this.service.removeFile({ ...context, id }, attachmentId));
    reply.status(204);
  }

  @Route(sendCorrespondenceRoute)
  @RequirePermission('correspondence:send', correspondenceRouteResource('correspondence:send'))
  send(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('correspondenceId', idPipe) id: string,
  ): Promise<CorrespondenceDetail> {
    return this.command(request, reply, { projectId, id }, { action: 'send' });
  }

  @Route(acknowledgeCorrespondenceRoute)
  @RequirePermission(
    'correspondence:acknowledge',
    correspondenceRouteResource('correspondence:acknowledge'),
  )
  acknowledge(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('correspondenceId', idPipe) id: string,
  ): Promise<CorrespondenceDetail> {
    return this.command(request, reply, { projectId, id }, { action: 'acknowledge' });
  }

  @Route(stateCorrespondenceEffectRoute)
  @RequirePermission(
    'correspondence:acknowledge',
    correspondenceRouteResource('correspondence:acknowledge'),
  )
  stateEffect(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('correspondenceId', idPipe) id: string,
    @Body(new ZodValidationPipe(stateCorrespondenceEffectRequestSchema))
    input: StateCorrespondenceEffectRequest,
  ): Promise<CorrespondenceDetail> {
    const command = { action: 'stateEffect', input } as const;
    return this.command(request, reply, { projectId, id }, command);
  }

  @Route(closeCorrespondenceRoute)
  @RequirePermission('correspondence:send', correspondenceRouteResource('correspondence:send'))
  close(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('correspondenceId', idPipe) id: string,
  ): Promise<CorrespondenceDetail> {
    return this.command(request, reply, { projectId, id }, { action: 'close' });
  }

  @Route(voidCorrespondenceRoute)
  @RequirePermission('correspondence:send', correspondenceRouteResource('correspondence:send'))
  void(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('correspondenceId', idPipe) id: string,
    @Body(new ZodValidationPipe(voidCorrespondenceRequestSchema)) input: VoidCorrespondenceRequest,
  ): Promise<CorrespondenceDetail> {
    return this.command(request, reply, { projectId, id }, { action: 'void', input });
  }

  private async command(
    request: FastifyRequest,
    reply: FastifyReply,
    { projectId, id }: { readonly projectId: string; readonly id: string },
    command: CorrespondenceCommand,
  ): Promise<CorrespondenceDetail> {
    const { headers } = request;
    const answer = await this.commands.run(
      {
        ...contextOf(request, projectId),
        id,
        scope: scopeOf(request),
        keyHeader: headers[IDEMPOTENCY_KEY_HEADER.toLowerCase()] as string | undefined,
        ifMatch: headers['if-match'],
      },
      command,
    );
    reply.status(answer.status).headers(answer.headers);
    return answer.body;
  }
}
