import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  deleteDrawingNoteRoute,
  type DrawingNoteLayer,
  type DrawingNotesResponse,
  listDrawingNotesRoute,
  type MarkupDocument,
  markupDocumentSchema,
  PROBLEM_CODES,
  putDrawingNoteLayerRoute,
  putDrawingNoteRoute,
  shareDrawingNoteRoute,
} from '@pm/contracts';
import { decide } from '@pm/policy';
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
import { noteContext, noteResource, registerResource } from '../register/drawing.resource.js';
import { DrawingNotesService, type NotesRequest } from './drawing-notes.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

function requestOf(
  request: FastifyRequest,
  projectId: string,
  drawingId: string,
  revisionId: string,
): NotesRequest {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  const scope = getRequestScope(request);
  if (scope === undefined) throw new Error('A project route has no request scope.');
  const { tenantId, userId, orgId } = principal;
  return { caller: { tenantId, userId, orgId }, scope, projectId, drawingId, revisionId };
}

function withEtag(reply: FastifyReply, layer: DrawingNoteLayer): DrawingNoteLayer {
  reply.header('etag', formatRowVersionEtag(layer.rowVersion ?? 1));
  return layer;
}

/**
 * Reading asks for the drawing register; writing and sharing ask for `drawing_note:create` on the
 * drawing's discipline and location. Which revision a company may see is row security.
 */
@Controller()
export class DrawingNotesController {
  constructor(@Inject(DrawingNotesService) private readonly notes: DrawingNotesService) {}

  @Route(listDrawingNotesRoute)
  @RequirePermission('drawing:view', registerResource)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
  ): Promise<DrawingNotesResponse> {
    const principal = getRequestPrincipal(request);
    return this.notes.list(
      requestOf(request, projectId, drawingId, revisionId),
      async (tx, { drawing }) =>
        principal !== undefined &&
        decide({
          principal,
          permission: 'drawing_note:create',
          resource: await noteContext(tx, principal, projectId, drawing),
        }).effect === 'allow',
    );
  }

  @Route(putDrawingNoteRoute)
  @RequirePermission('drawing_note:create', noteResource)
  async start(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Body(new ZodValidationPipe(markupDocumentSchema)) body: MarkupDocument,
  ): Promise<DrawingNoteLayer> {
    const at = requestOf(request, projectId, drawingId, revisionId);
    return withEtag(reply, await this.notes.start(at, body));
  }

  @Route(putDrawingNoteLayerRoute)
  @RequirePermission('drawing_note:create', noteResource)
  async save(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Param('layerId', idPipe) layerId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(markupDocumentSchema)) body: MarkupDocument,
  ): Promise<DrawingNoteLayer> {
    const at = requestOf(request, projectId, drawingId, revisionId);
    return withEtag(reply, await this.notes.save(at, layerId, parseIfMatch(ifMatch), body));
  }

  @Route(deleteDrawingNoteRoute)
  @RequirePermission('drawing_note:create', noteResource)
  async remove(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Param('layerId', idPipe) layerId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<{ layerId: string }> {
    return this.notes.remove(
      requestOf(request, projectId, drawingId, revisionId),
      layerId,
      parseIfMatch(ifMatch),
    );
  }

  @Route(shareDrawingNoteRoute)
  @RequirePermission('drawing_note:create', noteResource)
  async share(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Param('layerId', idPipe) layerId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
  ): Promise<DrawingNoteLayer> {
    const key = parseIdempotencyKey(keyHeader, 'required');
    if (key === undefined) throw new Error('A required idempotency key is never absent.');
    const { response, replayed } = await this.notes.share(
      requestOf(request, projectId, drawingId, revisionId),
      layerId,
      key,
      parseIfMatch(ifMatch),
    );
    reply
      .status(response.status)
      .headers(
        replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      );
    return response.body as DrawingNoteLayer;
  }
}
