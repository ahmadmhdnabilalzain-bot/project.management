import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  createSubmittalRequestSchema,
  answerSubmittalClarificationRoute,
  answerSubmittalClarificationSchema,
  askForSubmittalDocumentsAgainRoute,
  confirmSubmittalDrawingRoute,
  createSubmittalRoute,
  type CreateSubmittalRequest,
  getSubmittalRevisionRoute,
  getSubmittalRoute,
  listSubmittalSignaturesRoute,
  listSubmittalsQuerySchema,
  listSubmittalsRoute,
  type ListSubmittalsQuery,
  PROBLEM_CODES,
  recallSubmittalRoute,
  removeSubmittalFileRoute,
  setSubmittalFileRequestSchema,
  setSubmittalFileRoute,
  startSubmittalRevisionRoute,
  submitSubmittalRoute,
  type SetSubmittalFileRequest,
  type SubmittalDetail,
  type SubmittalDocumentsAsked,
  type SubmittalListResponse,
  type SubmittalSignatureList,
  type SubmittalRevisionDetail,
  updateSubmittalRequestSchema,
  updateSubmittalRoute,
  type UpdateSubmittalRequest,
  withdrawSubmittalRoute,
} from '@pm/contracts';
import { z } from 'zod';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
  type RequestPrincipal,
} from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { instantList, listScope } from '../../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../../platform/idempotency/index.js';
import { SubmittalDocumentRequests } from './submittal-document-requests.js';
import { submittalAccess } from './submittal.access.js';
import {
  type CommandRequest,
  type CreatedSubmittal,
  SubmittalCommands,
} from './submittal.commands.js';
import { SubmittalClarificationService } from './submittal-clarification.service.js';
import { SubmittalFileService } from './submittal-file.service.js';
import { SubmittalDraftService } from './submittal-draft.service.js';
import { SubmittalSignatureService } from './submittal-signature.service.js';
import { toRevisionDetail, toSubmittalDetail, toSubmittalResponse } from './submittal.mapper.js';
import type { SubmittalCaller } from './submittal.model.js';
import { submittalRouteResource } from './submittal.resource.js';

const CURSOR = instantList('submittals', 'createdAt desc,id desc');
const projectPipe = new ZodValidationPipe(z.uuid());
const submittalPipe = new ZodValidationPipe(z.uuid());
const attachmentPipe = new ZodValidationPipe(z.uuid());
const stepPipe = new ZodValidationPipe(z.uuid());
const revisionPipe = new ZodValidationPipe(z.uuid());

function principalOf(request: FastifyRequest): RequestPrincipal {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  return principal;
}

/** `Link: rel="next"` (conventions 2.2), keeping the filters of this request. */
function nextLink(projectId: string, query: ListSubmittalsQuery, cursor: string): string {
  const params = new URLSearchParams(
    Object.entries({ ...query, cursor }).map(([key, value]) => [key, String(value)]),
  );
  return `</api${listSubmittalsRoute.path.replace('{projectId}', projectId)}?${params.toString()}>; rel="next"`;
}

function contextOf(request: FastifyRequest, projectId: string) {
  const principal = principalOf(request);
  const caller: SubmittalCaller = {
    tenantId: principal.tenantId,
    userId: principal.userId,
    orgId: principal.orgId,
  };
  return { caller, access: submittalAccess(principal, projectId) };
}

/** What the four commands on a submittal take from their request. */
function commandOf(
  request: FastifyRequest,
  projectId: string,
  named: Pick<CommandRequest, 'submittalId' | 'keyHeader' | 'ifMatch'>,
): CommandRequest {
  const scope = getRequestScope(request);
  if (scope === undefined) throw new Error('A project route has no request scope.');
  return { ...contextOf(request, projectId), ...named, scope, projectId };
}

function answer(reply: FastifyReply, result: CreatedSubmittal): SubmittalDetail {
  reply.status(result.status).headers(result.headers);
  return result.body;
}

@Controller()
export class SubmittalController {
  constructor(
    @Inject(SubmittalDraftService) private readonly drafts: SubmittalDraftService,
    @Inject(SubmittalCommands) private readonly commands: SubmittalCommands,
    @Inject(SubmittalFileService) private readonly files: SubmittalFileService,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
    @Inject(SubmittalDocumentRequests) private readonly documents: SubmittalDocumentRequests,
    @Inject(SubmittalSignatureService) private readonly signatures: SubmittalSignatureService,
    @Inject(SubmittalClarificationService)
    private readonly clarifications: SubmittalClarificationService,
  ) {}

  @Route(createSubmittalRoute)
  @RequirePermission('submittal:create', submittalRouteResource('submittal:create'))
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Body(new ZodValidationPipe(createSubmittalRequestSchema)) body: CreateSubmittalRequest,
  ): Promise<SubmittalDetail> {
    const created = await this.commands.create({
      ...contextOf(request, projectId),
      projectId,
      keyHeader,
      body,
    });
    reply.status(created.status).headers(created.headers);
    return created.body;
  }

  @Route(listSubmittalsRoute)
  @RequirePermission('submittal:view', submittalRouteResource('submittal:view'))
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Query(new ZodValidationPipe(listSubmittalsQuerySchema)) query: ListSubmittalsQuery,
  ): Promise<SubmittalListResponse> {
    const { caller, access } = contextOf(request, projectId);
    const { cursor } = query;
    const scope = listScope(caller.tenantId, { ...query, projectId });
    const after = cursor === undefined ? undefined : this.cursors.decode(CURSOR, scope, cursor);
    const page = await this.drafts.list(caller, projectId, access, query, after);
    const nextCursor = page.next === null ? null : this.cursors.encode(CURSOR, scope, page.next);
    if (nextCursor !== null) {
      reply.header('link', nextLink(projectId, query, nextCursor));
    }
    return {
      data: page.items.map((item) => toSubmittalResponse(item, { caller, access })),
      page: { limit: query.limit, nextCursor },
    };
  }

  @Route(getSubmittalRoute)
  @RequirePermission('submittal:view', submittalRouteResource('submittal:view'))
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('submittalId', submittalPipe) submittalId: string,
  ): Promise<SubmittalDetail> {
    const { caller, access } = contextOf(request, projectId);
    const submittal = await this.drafts.get(caller, projectId, access, submittalId);
    reply.header('etag', formatRowVersionEtag(submittal.rowVersion));
    return toSubmittalDetail(submittal, { caller, access });
  }

  @Route(listSubmittalSignaturesRoute)
  @RequirePermission('submittal:view', submittalRouteResource('submittal:view'))
  async listSignatures(
    @Req() request: FastifyRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Param('submittalId', submittalPipe) submittalId: string,
  ): Promise<SubmittalSignatureList> {
    const { caller, access } = contextOf(request, projectId);
    return { data: await this.signatures.list(caller, projectId, access, submittalId) };
  }

  @Route(getSubmittalRevisionRoute)
  @RequirePermission('submittal:view', submittalRouteResource('submittal:view'))
  async getRevision(
    @Req() request: FastifyRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Param('submittalId', submittalPipe) submittalId: string,
    @Param('revisionId', revisionPipe) revisionId: string,
  ): Promise<SubmittalRevisionDetail> {
    const { caller, access } = contextOf(request, projectId);
    const target = { id: submittalId, revisionId };
    const found = await this.drafts.getRevision(caller, projectId, access, target);
    return toRevisionDetail(found, { caller, access });
  }

  @Route(updateSubmittalRoute)
  @RequirePermission('submittal:edit', submittalRouteResource('submittal:edit'))
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('submittalId', submittalPipe) submittalId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateSubmittalRequestSchema)) body: UpdateSubmittalRequest,
  ): Promise<SubmittalDetail> {
    const { caller, access } = contextOf(request, projectId);
    const submittal = await this.drafts.update(
      caller,
      projectId,
      access,
      submittalId,
      parseIfMatch(ifMatch),
      body,
    );
    reply.header('etag', formatRowVersionEtag(submittal.rowVersion));
    return toSubmittalDetail(submittal, { caller, access });
  }

  @Route(setSubmittalFileRoute)
  @RequirePermission('submittal:edit', submittalRouteResource('submittal:edit'))
  async setFile(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('submittalId', submittalPipe) submittalId: string,
    @Param('attachmentId', attachmentPipe) attachmentId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(setSubmittalFileRequestSchema)) body: SetSubmittalFileRequest,
  ): Promise<SubmittalDetail> {
    const { caller, access } = contextOf(request, projectId);
    const target = { id: submittalId, attachmentId, version: parseIfMatch(ifMatch) };
    const submittal = await this.files.setFile(caller, projectId, access, target, body.role);
    reply.header('etag', formatRowVersionEtag(submittal.rowVersion));
    return toSubmittalDetail(submittal, { caller, access });
  }

  @Route(confirmSubmittalDrawingRoute)
  @RequirePermission('submittal:edit', submittalRouteResource('submittal:edit'))
  async confirmDrawing(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('submittalId', submittalPipe) submittalId: string,
    @Param('attachmentId', attachmentPipe) attachmentId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<SubmittalDetail> {
    const { caller, access } = contextOf(request, projectId);
    const target = { id: submittalId, attachmentId, version: parseIfMatch(ifMatch) };
    const submittal = await this.files.confirmDrawing(caller, projectId, access, target);
    reply.header('etag', formatRowVersionEtag(submittal.rowVersion));
    return toSubmittalDetail(submittal, { caller, access });
  }

  @Route(removeSubmittalFileRoute)
  @RequirePermission('submittal:edit', submittalRouteResource('submittal:edit'))
  async removeFile(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('submittalId', submittalPipe) submittalId: string,
    @Param('attachmentId', attachmentPipe) attachmentId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<SubmittalDetail> {
    const { caller, access } = contextOf(request, projectId);
    const target = { id: submittalId, attachmentId, version: parseIfMatch(ifMatch) };
    const submittal = await this.files.removeFile(caller, projectId, access, target);
    reply.header('etag', formatRowVersionEtag(submittal.rowVersion));
    return toSubmittalDetail(submittal, { caller, access });
  }

  @Route(submitSubmittalRoute)
  @RequirePermission('submittal:submit', submittalRouteResource('submittal:submit'))
  async submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('submittalId', submittalPipe) submittalId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<SubmittalDetail> {
    const target = commandOf(request, projectId, { submittalId, keyHeader, ifMatch });
    return answer(reply, await this.commands.submit(target));
  }

  @Route(answerSubmittalClarificationRoute)
  @RequirePermission('submittal:submit', submittalRouteResource('submittal:submit'))
  async answerClarification(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('submittalId', submittalPipe) submittalId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Body(new ZodValidationPipe(answerSubmittalClarificationSchema))
    body: z.infer<typeof answerSubmittalClarificationSchema>,
  ): Promise<SubmittalDetail> {
    const target = commandOf(request, projectId, { submittalId, keyHeader, ifMatch: undefined });
    return answer(reply, await this.clarifications.answer({ ...target, ...body }));
  }

  @Route(recallSubmittalRoute)
  @RequirePermission('submittal:submit', submittalRouteResource('submittal:submit'))
  async recall(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('submittalId', submittalPipe) submittalId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<SubmittalDetail> {
    const target = commandOf(request, projectId, { submittalId, keyHeader, ifMatch });
    return answer(reply, await this.commands.recall(target));
  }

  @Route(withdrawSubmittalRoute)
  @RequirePermission('submittal:close', submittalRouteResource('submittal:close'))
  async withdraw(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('submittalId', submittalPipe) submittalId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<SubmittalDetail> {
    const target = commandOf(request, projectId, { submittalId, keyHeader, ifMatch });
    return answer(reply, await this.commands.withdraw(target));
  }

  @Route(askForSubmittalDocumentsAgainRoute)
  @RequirePermission('submittal:view', submittalRouteResource('submittal:view'))
  async askForDocumentsAgain(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('submittalId', submittalPipe) submittalId: string,
    @Param('stepId', stepPipe) stepId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
  ): Promise<SubmittalDocumentsAsked> {
    const scope = getRequestScope(request);
    if (scope === undefined) throw new Error('A project route has no request scope.');
    const result = await this.documents.askAgain({
      ...contextOf(request, projectId),
      scope,
      projectId,
      submittalId,
      stepId,
      keyHeader,
    });
    reply.status(result.status).headers(result.headers);
    return result.body;
  }

  @Route(startSubmittalRevisionRoute)
  @RequirePermission('submittal:create', submittalRouteResource('submittal:create'))
  async startRevision(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('submittalId', submittalPipe) submittalId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<SubmittalDetail> {
    const target = commandOf(request, projectId, { submittalId, keyHeader, ifMatch });
    return answer(reply, await this.commands.startRevision(target));
  }
}
