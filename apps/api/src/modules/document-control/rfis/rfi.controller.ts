import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  answerRfiRequestSchema,
  answerRfiRoute,
  closeRfiRoute,
  createRfiRequestSchema,
  createRfiRoute,
  type CreateRfiRequest,
  getRfiRoute,
  issueRfiRoute,
  listRfiPartiesRoute,
  redirectRfiRoute,
  redirectRfiRequestSchema,
  removeRfiAnswerFileRoute,
  type RedirectRfiRequest,
  openRfiAnswerFilesRoute,
  type RfiAnswerFiles,
  listRfisQuerySchema,
  listRfisRoute,
  type ListRfisQuery,
  PROBLEM_CODES,
  reopenRfiRoute,
  replyRfiRoute,
  requestRfiClarificationRoute,
  type RfiDetail,
  type RfiListResponse,
  type RfiParties,
  rfiTextRequestSchema,
  updateRfiRequestSchema,
  updateRfiRoute,
  type UpdateRfiRequest,
  voidRfiRequestSchema,
  voidRfiRoute,
  type AnswerRfiRequest,
  type RfiTextRequest,
  type VoidRfiRequest,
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
import { rfiAccess } from './rfi.access.js';
import { RetiredObjects } from '../../attachments/retired-objects.js';
import { RfiCommands } from './rfi.commands.js';
import { toRfiDetail, toRfiResponse } from './rfi.mapper.js';
import { rfiRouteResource } from './rfi.resource.js';
import { type RfiCommand, RfiService } from './rfi.service.js';

export const RFI_CLOCK = Symbol('RFI_CLOCK');

const CURSOR = instantList('rfis', 'createdAt desc,id desc');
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
    access: rfiAccess(principal, projectId),
    projectId,
  };
}

function scopeOf(request: FastifyRequest) {
  const scope = getRequestScope(request);
  if (scope === undefined) throw new Error('A project route has no request scope.');
  return scope;
}

/** `Link: rel="next"` (conventions 2.2), keeping the filters of this request. */
function nextLink(projectId: string, query: ListRfisQuery, cursor: string): string {
  const params = new URLSearchParams(
    Object.entries({ ...query, cursor }).map(([key, value]) => [key, String(value)]),
  );
  return `</api${listRfisRoute.path.replace('{projectId}', projectId)}?${params.toString()}>; rel="next"`;
}

@Controller()
export class RfiController {
  constructor(
    @Inject(RfiService) private readonly rfis: RfiService,
    @Inject(RfiCommands) private readonly commands: RfiCommands,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
    @Inject(RFI_CLOCK) private readonly clock: Clock,
    @Inject(RetiredObjects) private readonly objects: RetiredObjects,
  ) {}

  @Route(createRfiRoute)
  @RequirePermission('rfi:create', rfiRouteResource('rfi:create'))
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Body(new ZodValidationPipe(createRfiRequestSchema)) body: CreateRfiRequest,
  ): Promise<RfiDetail> {
    const answer = await this.commands.create({
      ...contextOf(request, projectId),
      scope: scopeOf(request),
      keyHeader,
      body,
    });
    reply.status(answer.status).headers(answer.headers);
    return answer.body;
  }

  @Route(listRfisRoute)
  @RequirePermission('rfi:view', rfiRouteResource('rfi:view'))
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listRfisQuerySchema)) query: ListRfisQuery,
  ): Promise<RfiListResponse> {
    const { caller, access } = contextOf(request, projectId);
    const { cursor } = query;
    const scope = listScope(caller.tenantId, { ...query, projectId });
    const after = cursor === undefined ? undefined : this.cursors.decode(CURSOR, scope, cursor);
    const page = await this.rfis.list(caller, projectId, access, query, after);
    const nextCursor = page.next === null ? null : this.cursors.encode(CURSOR, scope, page.next);
    if (nextCursor !== null) reply.header('link', nextLink(projectId, query, nextCursor));
    const viewer = { access, now: this.clock.now() };
    return {
      data: page.items.map((rfi) => toRfiResponse(rfi, viewer)),
      page: { limit: query.limit, nextCursor },
    };
  }

  @Route(listRfiPartiesRoute)
  @RequirePermission('rfi:create', rfiRouteResource('rfi:create'))
  async parties(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<RfiParties> {
    const { caller } = contextOf(request, projectId);
    return this.rfis.parties(caller, projectId);
  }

  @Route(getRfiRoute)
  @RequirePermission('rfi:view', rfiRouteResource('rfi:view'))
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('rfiId', idPipe) id: string,
  ): Promise<RfiDetail> {
    const context = contextOf(request, projectId);
    const { rfi, entries, answerFilesRecordId } = await this.rfis.get({ ...context, id });
    reply.header('etag', formatRowVersionEtag(rfi.rowVersion));
    return toRfiDetail(rfi, entries, this.viewerOf(context), answerFilesRecordId ?? null);
  }

  @Route(updateRfiRoute)
  @RequirePermission('rfi:edit', rfiRouteResource('rfi:edit'))
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('rfiId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateRfiRequestSchema)) body: UpdateRfiRequest,
  ): Promise<RfiDetail> {
    const context = contextOf(request, projectId);
    const { rfi, entries } = await this.rfis.update(
      { ...context, id },
      parseIfMatch(ifMatch),
      body,
    );
    reply.header('etag', formatRowVersionEtag(rfi.rowVersion));
    return toRfiDetail(rfi, entries, this.viewerOf(context));
  }

  @Route(issueRfiRoute)
  @RequirePermission('rfi:submit', rfiRouteResource('rfi:submit'))
  issue(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('rfiId', idPipe) id: string,
  ): Promise<RfiDetail> {
    return this.command(request, reply, { projectId, id }, { action: 'issue' });
  }

  @Route(requestRfiClarificationRoute)
  @RequirePermission('rfi:respond', rfiRouteResource('rfi:respond'))
  requestClarification(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('rfiId', idPipe) id: string,
    @Body(new ZodValidationPipe(rfiTextRequestSchema)) input: RfiTextRequest,
  ): Promise<RfiDetail> {
    const command = { action: 'requestClarification', input } as const;
    return this.command(request, reply, { projectId, id }, command);
  }

  @Route(replyRfiRoute)
  @RequirePermission('rfi:edit', rfiRouteResource('rfi:edit'))
  reply(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('rfiId', idPipe) id: string,
    @Body(new ZodValidationPipe(rfiTextRequestSchema)) input: RfiTextRequest,
  ): Promise<RfiDetail> {
    return this.command(request, reply, { projectId, id }, { action: 'reply', input });
  }

  @Route(answerRfiRoute)
  @RequirePermission('rfi:respond', rfiRouteResource('rfi:respond'))
  answer(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('rfiId', idPipe) id: string,
    @Body(new ZodValidationPipe(answerRfiRequestSchema)) input: AnswerRfiRequest,
  ): Promise<RfiDetail> {
    return this.command(request, reply, { projectId, id }, { action: 'answer', input });
  }

  @Route(closeRfiRoute)
  @RequirePermission('rfi:close', rfiRouteResource('rfi:close'))
  close(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('rfiId', idPipe) id: string,
  ): Promise<RfiDetail> {
    return this.command(request, reply, { projectId, id }, { action: 'close' });
  }

  @Route(voidRfiRoute)
  @RequirePermission('rfi:close', rfiRouteResource('rfi:close'))
  void(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('rfiId', idPipe) id: string,
    @Body(new ZodValidationPipe(voidRfiRequestSchema)) input: VoidRfiRequest,
  ): Promise<RfiDetail> {
    return this.command(request, reply, { projectId, id }, { action: 'void', input });
  }

  @Route(reopenRfiRoute)
  @RequirePermission('rfi:reopen', rfiRouteResource('rfi:reopen'))
  reopen(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('rfiId', idPipe) id: string,
    @Body(new ZodValidationPipe(rfiTextRequestSchema)) input: RfiTextRequest,
  ): Promise<RfiDetail> {
    return this.command(request, reply, { projectId, id }, { action: 'reopen', input });
  }

  @Route(openRfiAnswerFilesRoute)
  @RequirePermission('rfi:respond', rfiRouteResource('rfi:respond'))
  openAnswerFiles(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('rfiId', idPipe) id: string,
  ): Promise<RfiAnswerFiles> {
    const { caller, access } = contextOf(request, projectId);
    return this.rfis.answerFiles({ caller, projectId, access, id });
  }

  @Route(redirectRfiRoute)
  @RequirePermission('rfi:submit', rfiRouteResource('rfi:submit'))
  redirect(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('rfiId', idPipe) id: string,
    @Body(new ZodValidationPipe(redirectRfiRequestSchema)) input: RedirectRfiRequest,
  ): Promise<RfiDetail> {
    return this.command(request, reply, { projectId, id }, { action: 'redirect', input });
  }

  @Route(removeRfiAnswerFileRoute)
  @RequirePermission('rfi:respond', rfiRouteResource('rfi:respond'))
  async removeAnswerFile(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('rfiId', idPipe) id: string,
    @Param('attachmentId', idPipe) attachmentId: string,
  ): Promise<void> {
    const { caller, access } = contextOf(request, projectId);
    const target = { caller, projectId, access, id };
    await this.objects.discard(await this.rfis.removeAnswerFile(target, attachmentId));
    reply.status(204);
  }

  private viewerOf({ access }: ReturnType<typeof contextOf>) {
    return { access, now: this.clock.now() };
  }

  private async command(
    request: FastifyRequest,
    reply: FastifyReply,
    { projectId, id }: { readonly projectId: string; readonly id: string },
    command: RfiCommand,
  ): Promise<RfiDetail> {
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
