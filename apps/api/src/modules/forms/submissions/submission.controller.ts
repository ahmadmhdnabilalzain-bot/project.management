import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  correctFormRequestSchema,
  correctFormRoute,
  type CorrectFormRequest,
  createFormSignatureChallengeRoute,
  createFormSubmissionRequestSchema,
  createFormSubmissionRoute,
  dropFormCorrectionRoute,
  type CreateFormSubmissionRequest,
  type FormChoiceList,
  type FormSignatureChallengeResponse,
  type FormSubmissionDetail,
  type FormSubmissionList,
  getFormSubmissionRoute,
  listFormChoicesRoute,
  listFormSubmissionsQuerySchema,
  listFormSubmissionsRoute,
  type ListFormSubmissionsQuery,
  PROBLEM_CODES,
  type FormPlaceList,
  searchFormPlacesQuerySchema,
  searchFormPlacesRoute,
  type SearchFormPlacesQuery,
  saveFormValuesRequestSchema,
  saveFormValuesRoute,
  type SaveFormValuesRequest,
  submitFormRequestSchema,
  submitFormRoute,
  type SubmitFormRequest,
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
import { instantList, listScope } from '../../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../../platform/idempotency/index.js';
import { SigningRateLimitedError } from '../../signatures/signature.errors.js';
import { submissionRouteResource } from './submission.access.js';
import { SubmissionCommands } from './submission.commands.js';
import { SubmissionCorrections } from './submission.corrections.js';
import { type SubmissionContext, SubmissionService } from './submission.service.js';
import { SubmissionSubmitService } from './submission.submit.js';

const CURSOR = instantList('form_submissions', 'createdAt desc,id desc');
const idPipe = new ZodValidationPipe(z.uuid());

function contextOf(request: FastifyRequest, projectId: string): SubmissionContext {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  if (scope === undefined) throw new Error('A project route has no request scope.');
  return { principal, scope, projectId };
}

const tagged = (reply: FastifyReply, body: FormSubmissionDetail): FormSubmissionDetail => {
  void reply.header('etag', formatRowVersionEtag(body.rowVersion));
  return body;
};

/** HTTP transport of filled-in forms. */
@Controller()
export class SubmissionController {
  constructor(
    @Inject(SubmissionService) private readonly submissions: SubmissionService,
    @Inject(SubmissionSubmitService) private readonly submitting: SubmissionSubmitService,
    @Inject(SubmissionCorrections) private readonly corrections: SubmissionCorrections,
    @Inject(SubmissionCommands) private readonly commands: SubmissionCommands,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(listFormChoicesRoute)
  @RequirePermission('form_submission:create', submissionRouteResource('form_submission:create'))
  choices(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<FormChoiceList> {
    return this.submissions.choices(contextOf(request, projectId));
  }

  @Route(listFormSubmissionsRoute)
  @RequirePermission('form_submission:view', submissionRouteResource('form_submission:view'))
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listFormSubmissionsQuerySchema)) query: ListFormSubmissionsQuery,
  ): Promise<FormSubmissionList> {
    const context = contextOf(request, projectId);
    const scope = listScope(context.principal.tenantId, { ...query, projectId });
    const { cursor, ...rest } = query;
    const after = cursor === undefined ? undefined : this.cursors.decode(CURSOR, scope, cursor);
    const page = await this.submissions.list(context, rest, after);
    const nextCursor = page.next === null ? null : this.cursors.encode(CURSOR, scope, page.next);
    if (nextCursor !== null) {
      const params = new URLSearchParams(
        Object.entries({ ...query, cursor: nextCursor }).map(([k, v]) => [k, String(v)]),
      );
      const path = listFormSubmissionsRoute.path.replace('{projectId}', projectId);
      void reply.header('link', `</api${path}?${params.toString()}>; rel="next"`);
    }
    return { items: [...page.items], nextCursor };
  }

  @Route(getFormSubmissionRoute)
  @RequirePermission('form_submission:view', submissionRouteResource('form_submission:view'))
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('submissionId', idPipe) id: string,
  ): Promise<FormSubmissionDetail> {
    return tagged(reply, await this.submissions.get(contextOf(request, projectId), id));
  }

  @Route(searchFormPlacesRoute)
  @RequirePermission('form_submission:edit', submissionRouteResource('form_submission:edit'))
  places(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('submissionId', idPipe) id: string,
    @Query(new ZodValidationPipe(searchFormPlacesQuerySchema)) query: SearchFormPlacesQuery,
  ): Promise<FormPlaceList> {
    return this.submissions.places(contextOf(request, projectId), id, query);
  }

  @Route(createFormSubmissionRoute)
  @RequirePermission('form_submission:create', submissionRouteResource('form_submission:create'))
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Body(new ZodValidationPipe(createFormSubmissionRequestSchema))
    body: CreateFormSubmissionRequest,
  ): Promise<FormSubmissionDetail> {
    const context = contextOf(request, projectId);
    const answer = await this.commands.once({
      context,
      keyHeader,
      route: createFormSubmissionRoute.path,
      pathParams: { projectId },
      body,
      status: 201,
      work: (tx) => this.submissions.createIn(tx, context, body),
    });
    void reply.status(answer.status).headers(answer.headers);
    return answer.body;
  }

  @Route(saveFormValuesRoute)
  @RequirePermission('form_submission:edit', submissionRouteResource('form_submission:edit'))
  async save(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('submissionId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(saveFormValuesRequestSchema)) body: SaveFormValuesRequest,
  ): Promise<FormSubmissionDetail> {
    const context = contextOf(request, projectId);
    const version = parseIfMatch(ifMatch);
    return tagged(reply, await this.submissions.save(context, id, version, body.values));
  }

  @Route(createFormSignatureChallengeRoute)
  @RequirePermission('form_submission:submit', submissionRouteResource('form_submission:submit'))
  async challenge(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('submissionId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<FormSignatureChallengeResponse> {
    const context = contextOf(request, projectId);
    try {
      const shown = await this.submitting.challenge(context, id, parseIfMatch(ifMatch), request);
      void reply.status(201);
      return shown;
    } catch (error) {
      if (error instanceof SigningRateLimitedError) {
        void reply.header('retry-after', String(error.retryAfterSeconds));
      }
      throw error;
    }
  }

  @Route(submitFormRoute)
  @RequirePermission('form_submission:submit', submissionRouteResource('form_submission:submit'))
  async submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('submissionId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Body(new ZodValidationPipe(submitFormRequestSchema)) body: SubmitFormRequest,
  ): Promise<FormSubmissionDetail> {
    const context = contextOf(request, projectId);
    const version = parseIfMatch(ifMatch);
    // Before the transaction: a tenant that never signed gets its seal key.
    await this.submitting.prepare(context, body);
    const answer = await this.commands.once({
      context,
      keyHeader,
      route: submitFormRoute.path,
      pathParams: { projectId, submissionId: id },
      body,
      status: 200,
      work: (tx) => this.submitting.submitIn(tx, context, id, version, body, request),
    });
    void reply.status(answer.status).headers(answer.headers);
    return answer.body;
  }

  @Route(correctFormRoute)
  @RequirePermission('form_submission:edit', submissionRouteResource('form_submission:edit'))
  async correct(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('submissionId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Body(new ZodValidationPipe(correctFormRequestSchema)) body: CorrectFormRequest,
  ): Promise<FormSubmissionDetail> {
    const context = contextOf(request, projectId);
    const version = parseIfMatch(ifMatch);
    const answer = await this.commands.once({
      context,
      keyHeader,
      route: correctFormRoute.path,
      pathParams: { projectId, submissionId: id },
      body,
      status: 200,
      work: (tx) => this.corrections.correctIn(tx, context, id, version, body.reason),
    });
    void reply.status(answer.status).headers(answer.headers);
    return answer.body;
  }

  @Route(dropFormCorrectionRoute)
  @RequirePermission('form_submission:edit', submissionRouteResource('form_submission:edit'))
  async dropCorrection(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('submissionId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
  ): Promise<FormSubmissionDetail> {
    const context = contextOf(request, projectId);
    const version = parseIfMatch(ifMatch);
    const answer = await this.commands.once({
      context,
      keyHeader,
      route: dropFormCorrectionRoute.path,
      pathParams: { projectId, submissionId: id },
      body: {},
      status: 200,
      work: (tx) => this.corrections.dropCorrectionIn(tx, context, id, version),
    });
    void reply.status(answer.status).headers(answer.headers);
    return answer.body;
  }
}
