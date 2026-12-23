import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  createReviewCommentRequestSchema,
  createReviewCommentRoute,
  type CreateReviewCommentRequest,
  deleteMarkupLayerRoute,
  deleteReviewCommentRoute,
  listMarkupLayersRoute,
  listReviewCommentsRoute,
  type MarkupDocument,
  type MarkupLayer,
  type MarkupLayersResponse,
  PROBLEM_CODES,
  putMarkupLayerRequestSchema,
  putMarkupLayerRoute,
  type ReviewComment,
  type ReviewCommentsResponse,
  updateReviewCommentRequestSchema,
  updateReviewCommentRoute,
  type UpdateReviewCommentRequest,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import {
  IDEMPOTENCY_KEY_HEADER,
  parseIdempotencyKey,
} from '../../../platform/idempotency/index.js';
import { submittalAccess } from '../submittals/submittal.access.js';
import { submittalRouteResource } from '../submittals/submittal.resource.js';
import { type MarkupRequest, MarkupService } from './markup.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const revisionPipe = new ZodValidationPipe(z.coerce.number().int().min(1).max(100_000));

const view = () => RequirePermission('submittal:view', submittalRouteResource('submittal:view'));

/**
 * Who may write follows from holding the open step, not from a permission of the route (design
 * §2), so every route asks for reading the submittal and the service decides the rest.
 */
export function requestOf(
  request: FastifyRequest,
  projectId: string,
  submittalId: string,
  revisionNo: number,
): MarkupRequest {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  const scope = getRequestScope(request);
  if (scope === undefined) throw new Error('A project route has no request scope.');
  return {
    caller: { tenantId: principal.tenantId, userId: principal.userId, orgId: principal.orgId },
    access: submittalAccess(principal, projectId),
    scope,
    projectId,
    submittalId,
    revisionNo,
  };
}

@Controller()
export class MarkupController {
  constructor(@Inject(MarkupService) private readonly markup: MarkupService) {}

  @Route(listMarkupLayersRoute)
  @view()
  async layers(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Param('revisionNo', revisionPipe) revisionNo: number,
    @Param('fileId', idPipe) fileId: string,
  ): Promise<MarkupLayersResponse> {
    return this.markup.layers(requestOf(request, projectId, submittalId, revisionNo), fileId);
  }

  @Route(putMarkupLayerRoute)
  @view()
  async save(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Param('revisionNo', revisionPipe) revisionNo: number,
    @Param('fileId', idPipe) fileId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(putMarkupLayerRequestSchema)) body: MarkupDocument,
  ): Promise<MarkupLayer> {
    const layer = await this.markup.saveLayer(
      requestOf(request, projectId, submittalId, revisionNo),
      fileId,
      ifMatch === undefined ? undefined : parseIfMatch(ifMatch),
      body,
    );
    reply.header('etag', formatRowVersionEtag(layer.rowVersion ?? 1));
    return layer;
  }

  @Route(deleteMarkupLayerRoute)
  @view()
  async removeLayer(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Param('revisionNo', revisionPipe) revisionNo: number,
    @Param('fileId', idPipe) fileId: string,
    @Param('layerId', idPipe) layerId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<{ layerId: string }> {
    return this.markup.deleteLayer(
      requestOf(request, projectId, submittalId, revisionNo),
      fileId,
      layerId,
      parseIfMatch(ifMatch),
    );
  }

  @Route(listReviewCommentsRoute)
  @view()
  async comments(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Param('revisionNo', revisionPipe) revisionNo: number,
  ): Promise<ReviewCommentsResponse> {
    return this.markup.comments(requestOf(request, projectId, submittalId, revisionNo));
  }

  @Route(createReviewCommentRoute)
  @view()
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Param('revisionNo', revisionPipe) revisionNo: number,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Body(new ZodValidationPipe(createReviewCommentRequestSchema)) body: CreateReviewCommentRequest,
  ): Promise<ReviewComment> {
    const key = parseIdempotencyKey(keyHeader, 'required');
    if (key === undefined) throw new Error('A required idempotency key is never absent.');
    const { response, replayed } = await this.markup.createComment(
      requestOf(request, projectId, submittalId, revisionNo),
      key,
      body,
    );
    reply
      .status(response.status)
      .headers(
        replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      );
    return response.body as ReviewComment;
  }

  @Route(updateReviewCommentRoute)
  @view()
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Param('revisionNo', revisionPipe) revisionNo: number,
    @Param('commentId', idPipe) commentId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateReviewCommentRequestSchema)) body: UpdateReviewCommentRequest,
  ): Promise<ReviewComment> {
    const comment = await this.markup.updateComment(
      requestOf(request, projectId, submittalId, revisionNo),
      commentId,
      parseIfMatch(ifMatch),
      body,
    );
    reply.header('etag', formatRowVersionEtag(comment.rowVersion ?? 1));
    return comment;
  }

  @Route(deleteReviewCommentRoute)
  @view()
  async remove(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Param('revisionNo', revisionPipe) revisionNo: number,
    @Param('commentId', idPipe) commentId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<{ commentId: string }> {
    return this.markup.deleteComment(
      requestOf(request, projectId, submittalId, revisionNo),
      commentId,
      parseIfMatch(ifMatch),
    );
  }
}
