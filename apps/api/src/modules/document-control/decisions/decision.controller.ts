import {
  Body,
  Controller,
  Headers,
  HttpStatus,
  Inject,
  Param,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  createDecisionFileRequestSchema,
  createDecisionFileRoute,
  createDecisionLinkRequestSchema,
  createDecisionLinkRoute,
  createDecisionOptionRequestSchema,
  createDecisionOptionRoute,
  createDecisionRequestSchema,
  createDecisionRoute,
  type CreateDecisionFileRequest,
  type CreateDecisionLinkRequest,
  type CreateDecisionOptionRequest,
  type CreateDecisionRequest,
  type DecisionDetail,
  type DecisionListResponse,
  type DecisionUpdateList,
  getDecisionRoute,
  listDecisionsQuerySchema,
  listDecisionsRoute,
  type ListDecisionsQuery,
  listDecisionUpdatesRoute,
  PROBLEM_CODES,
  removeDecisionFileRoute,
  removeDecisionLinkRoute,
  removeDecisionOptionRoute,
  updateDecisionOptionRequestSchema,
  updateDecisionOptionRoute,
  updateDecisionRequestSchema,
  updateDecisionRoute,
  type UpdateDecisionOptionRequest,
  type UpdateDecisionRequest,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { Clock } from '../../../platform/events/clock.js';
import { listScope } from '../../../platform/http/cursor/instant-position.js';
import { type CursorList, CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../../platform/idempotency/index.js';
import { DecisionPartsService } from './decision-parts.service.js';
import { decisionAccess, decisionRouteResource } from './decision.access.js';
import { type DecisionAnswer, DecisionCommands } from './decision.commands.js';
import { toDecisionDetail, toDecisionResponse, toDecisionUpdates } from './decision.mapper.js';
import type { DecisionPosition } from './decision.repository.js';
import { DecisionService, type DecisionWithParts } from './decision.service.js';

export const DECISION_CLOCK = Symbol('DECISION_CLOCK');

const CURSOR: CursorList<DecisionPosition> = {
  name: 'client-decisions',
  sort: 'dueOn asc,id asc',
  position: z.strictObject({ dueOn: z.iso.date(), id: z.uuid() }),
};
const idPipe = new ZodValidationPipe(z.uuid());

function scopeOf(request: FastifyRequest, projectId: string) {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(
      PROBLEM_CODES.unauthorized,
      HttpStatus.UNAUTHORIZED,
      'Authentication is required.',
    );
  }
  const { tenantId, userId, orgId } = principal;
  return {
    caller: { tenantId, userId, orgId },
    principal,
    access: decisionAccess(principal, projectId),
    projectId,
  };
}

function requestScope(request: FastifyRequest) {
  const scope = getRequestScope(request);
  if (scope === undefined) throw new Error('A project route has no request scope.');
  return scope;
}

/** `Link: rel="next"` (conventions 2.2), keeping the filters of this request. */
function nextLink(projectId: string, query: ListDecisionsQuery, cursor: string): string {
  const params = new URLSearchParams(
    Object.entries({ ...query, cursor }).map(([key, value]) => [key, String(value)]),
  );
  return `</api${listDecisionsRoute.path.replace('{projectId}', projectId)}?${params.toString()}>; rel="next"`;
}

@Controller()
export class DecisionController {
  constructor(
    @Inject(DecisionService) private readonly decisions: DecisionService,
    @Inject(DecisionPartsService) private readonly parts: DecisionPartsService,
    @Inject(DecisionCommands) private readonly commands: DecisionCommands,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
    @Inject(DECISION_CLOCK) private readonly clock: Clock,
  ) {}

  @Route(createDecisionRoute)
  @RequirePermission('client_decision:create', decisionRouteResource('client_decision:create'))
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Body(new ZodValidationPipe(createDecisionRequestSchema)) body: CreateDecisionRequest,
  ): Promise<DecisionDetail> {
    const answer = await this.commands.create({
      ...scopeOf(request, projectId),
      scope: requestScope(request),
      keyHeader,
      body,
    });
    return this.send(reply, answer);
  }

  @Route(listDecisionsRoute)
  @RequirePermission('client_decision:view', decisionRouteResource('client_decision:view'))
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listDecisionsQuerySchema)) query: ListDecisionsQuery,
  ): Promise<DecisionListResponse> {
    const scope = scopeOf(request, projectId);
    const { cursor } = query;
    const signedFor = listScope(scope.caller.tenantId, { ...query, projectId });
    const after = cursor === undefined ? undefined : this.cursors.decode(CURSOR, signedFor, cursor);
    const page = await this.decisions.list(scope, query, after);
    const nextCursor =
      page.next === null ? null : this.cursors.encode(CURSOR, signedFor, page.next);
    if (nextCursor !== null) reply.header('link', nextLink(projectId, query, nextCursor));
    const viewer = { access: scope.access, calendar: page.calendar, now: this.clock.now() };
    return {
      data: page.items.map((decision) => toDecisionResponse(decision, viewer)),
      page: { limit: query.limit, nextCursor },
    };
  }

  @Route(getDecisionRoute)
  @RequirePermission('client_decision:view', decisionRouteResource('client_decision:view'))
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('decisionId', idPipe) id: string,
  ): Promise<DecisionDetail> {
    const target = { ...scopeOf(request, projectId), id };
    return this.detail(reply, target, await this.decisions.get(target));
  }

  @Route(updateDecisionRoute)
  @RequirePermission('client_decision:edit', decisionRouteResource('client_decision:edit'))
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('decisionId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateDecisionRequestSchema)) body: UpdateDecisionRequest,
  ): Promise<DecisionDetail> {
    const target = { ...scopeOf(request, projectId), id };
    const result = await this.decisions.update(target, parseIfMatch(ifMatch), body);
    return this.detail(reply, target, result);
  }

  @Route(listDecisionUpdatesRoute)
  @RequirePermission('client_decision:view', decisionRouteResource('client_decision:view'))
  async history(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('decisionId', idPipe) id: string,
  ): Promise<DecisionUpdateList> {
    const target = { ...scopeOf(request, projectId), id };
    return toDecisionUpdates(await this.decisions.history(target));
  }

  @Route(createDecisionOptionRoute)
  @RequirePermission('client_decision:edit', decisionRouteResource('client_decision:edit'))
  async addOption(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('decisionId', idPipe) id: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Body(new ZodValidationPipe(createDecisionOptionRequestSchema))
    body: CreateDecisionOptionRequest,
  ): Promise<DecisionDetail> {
    const keyed = this.keyed(request, projectId, id, keyHeader);
    const work = (tx: TenantTransaction) => this.parts.addOptionIn(tx, keyed, body);
    return this.send(reply, await this.commands.add(keyed, { part: 'option', body, work }));
  }

  @Route(updateDecisionOptionRoute)
  @RequirePermission('client_decision:edit', decisionRouteResource('client_decision:edit'))
  async updateOption(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('decisionId', idPipe) id: string,
    @Param('optionId', idPipe) optionId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateDecisionOptionRequestSchema))
    body: UpdateDecisionOptionRequest,
  ): Promise<DecisionDetail> {
    const target = { ...scopeOf(request, projectId), id };
    const version = parseIfMatch(ifMatch);
    const result = await this.parts.updateOption(target, version, optionId, body);
    return this.detail(reply, target, result);
  }

  @Route(removeDecisionOptionRoute)
  @RequirePermission('client_decision:edit', decisionRouteResource('client_decision:edit'))
  async removeOption(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('decisionId', idPipe) id: string,
    @Param('optionId', idPipe) optionId: string,
  ): Promise<DecisionDetail> {
    const target = { ...scopeOf(request, projectId), id };
    return this.detail(reply, target, await this.parts.removeOption(target, optionId));
  }

  @Route(createDecisionLinkRoute)
  @RequirePermission('client_decision:edit', decisionRouteResource('client_decision:edit'))
  async addLink(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('decisionId', idPipe) id: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Body(new ZodValidationPipe(createDecisionLinkRequestSchema)) body: CreateDecisionLinkRequest,
  ): Promise<DecisionDetail> {
    const keyed = this.keyed(request, projectId, id, keyHeader);
    const work = (tx: TenantTransaction) => this.parts.addLinkIn(tx, keyed, body);
    return this.send(reply, await this.commands.add(keyed, { part: 'link', body, work }));
  }

  @Route(removeDecisionLinkRoute)
  @RequirePermission('client_decision:edit', decisionRouteResource('client_decision:edit'))
  async removeLink(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('decisionId', idPipe) id: string,
    @Param('linkId', idPipe) linkId: string,
  ): Promise<DecisionDetail> {
    const target = { ...scopeOf(request, projectId), id };
    return this.detail(reply, target, await this.parts.removeLink(target, linkId));
  }

  @Route(createDecisionFileRoute)
  @RequirePermission('client_decision:edit', decisionRouteResource('client_decision:edit'))
  async addFile(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('decisionId', idPipe) id: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Body(new ZodValidationPipe(createDecisionFileRequestSchema)) body: CreateDecisionFileRequest,
  ): Promise<DecisionDetail> {
    const keyed = this.keyed(request, projectId, id, keyHeader);
    const work = (tx: TenantTransaction) => this.parts.addFileIn(tx, keyed, body);
    return this.send(reply, await this.commands.add(keyed, { part: 'file', body, work }));
  }

  @Route(removeDecisionFileRoute)
  @RequirePermission('client_decision:edit', decisionRouteResource('client_decision:edit'))
  async removeFile(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('decisionId', idPipe) id: string,
    @Param('fileId', idPipe) fileId: string,
  ): Promise<DecisionDetail> {
    const target = { ...scopeOf(request, projectId), id };
    return this.detail(reply, target, await this.parts.removeFile(target, fileId));
  }

  private keyed(
    request: FastifyRequest,
    projectId: string,
    id: string,
    keyHeader: string | undefined,
  ) {
    return { ...scopeOf(request, projectId), id, scope: requestScope(request), keyHeader };
  }

  private send(reply: FastifyReply, answer: DecisionAnswer): DecisionDetail {
    reply.status(answer.status).headers(answer.headers);
    return answer.body;
  }

  private detail(
    reply: FastifyReply,
    { access }: { readonly access: ReturnType<typeof decisionAccess> },
    result: DecisionWithParts,
  ): DecisionDetail {
    reply.header('etag', formatRowVersionEtag(result.decision.rowVersion));
    return toDecisionDetail(result, { access, calendar: result.calendar, now: this.clock.now() });
  }
}
