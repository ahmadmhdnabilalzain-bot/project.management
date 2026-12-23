import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Param,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CompanyRoute, RequirePermission } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import {
  createDefinitionRoute,
  type DefinitionListResponse,
  definitionIdParamSchema,
  type FormDefinitionDetailResponse,
  type FormDefinitionResponse,
  type FormDraftResponse,
  getDefinitionRoute,
  getDraftRoute,
  type LintReportResponse,
  lintDraftRoute,
  listDefinitionsQuerySchema,
  type ListDefinitionsQuery,
  listDefinitionsRoute,
  publishDraftRoute,
  type SaveDocumentRequest,
  saveDocumentRequestSchema,
  saveDraftRoute,
} from './form-definition.contract.js';
import { FormDefinitionService } from './form-definition.service.js';
import { FormPublishService } from './form-publish.service.js';
import { definitionResource, formTemplateResource } from './form-template.resource.js';
import type { FormVersionResponse } from './form-version.contract.js';
import { FormVersionService } from './form-version.service.js';
import { createOnce } from './idempotent-create.js';
import { actorOf } from './request-actor.js';
import { nextLink } from '../../platform/http/next-link.js';

const idPipe = new ZodValidationPipe(definitionIdParamSchema);
const documentPipe = new ZodValidationPipe(saveDocumentRequestSchema);

/** HTTP transport for form definitions, their drafts and publishing. */
@Controller()
export class FormDefinitionController {
  constructor(
    @Inject(FormDefinitionService) private readonly definitions: FormDefinitionService,
    @Inject(FormPublishService) private readonly publisher: FormPublishService,
    @Inject(FormVersionService) private readonly versions: FormVersionService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(listDefinitionsRoute)
  @CompanyRoute()
  @RequirePermission('form_template:view', formTemplateResource)
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Query(new ZodValidationPipe(listDefinitionsQuerySchema)) query: ListDefinitionsQuery,
  ): Promise<DefinitionListResponse> {
    const list = await this.definitions.list(actorOf(request), query);
    const { limit, nextCursor } = list.page;
    if (nextCursor !== null) {
      reply.header('link', nextLink(listDefinitionsRoute.path, { limit, cursor: nextCursor }));
    }
    return list;
  }

  @Route(createDefinitionRoute)
  @CompanyRoute()
  @RequirePermission('form_template:create', formTemplateResource)
  create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body(documentPipe) body: SaveDocumentRequest,
  ): Promise<FormDefinitionResponse> {
    const actor = actorOf(request);
    this.definitions.assertStorable(actor, body.document);
    return createOnce(this.idempotency, request, reply, {
      actor,
      routeTemplate: createDefinitionRoute.path,
      body,
      run: (tx) => this.definitions.createIn(tx, actor, body.document),
      headers: (created) => ({ location: `/api/v1/form-definitions/${created.id}` }),
    });
  }

  @Route(getDefinitionRoute)
  @CompanyRoute()
  @RequirePermission('form_template:view', definitionResource)
  get(
    @Req() request: FastifyRequest,
    @Param('definitionId', idPipe) definitionId: string,
  ): Promise<FormDefinitionDetailResponse> {
    return this.definitions.get(actorOf(request), definitionId);
  }

  @Route(getDraftRoute)
  @CompanyRoute()
  @RequirePermission('form_template:edit', definitionResource)
  async getDraft(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('definitionId', idPipe) definitionId: string,
  ): Promise<FormDraftResponse> {
    const draft = await this.definitions.draft(actorOf(request), definitionId);
    void reply.header('etag', formatRowVersionEtag(draft.rowVersion));
    return draft;
  }

  @Route(saveDraftRoute)
  @CompanyRoute()
  @RequirePermission('form_template:edit', definitionResource)
  async saveDraft(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('definitionId', idPipe) definitionId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(documentPipe) body: SaveDocumentRequest,
  ): Promise<FormDraftResponse> {
    const draft = await this.definitions.saveDraft(
      actorOf(request),
      definitionId,
      parseIfMatch(ifMatch),
      body.document,
    );
    void reply.header('etag', formatRowVersionEtag(draft.rowVersion));
    return draft;
  }

  @Route(lintDraftRoute)
  @CompanyRoute()
  @HttpCode(200)
  @RequirePermission('form_template:edit', definitionResource)
  lint(
    @Req() request: FastifyRequest,
    @Param('definitionId', idPipe) definitionId: string,
  ): Promise<LintReportResponse> {
    return this.definitions.lint(actorOf(request), definitionId);
  }

  @Route(publishDraftRoute)
  @CompanyRoute()
  @RequirePermission('form_template:publish', definitionResource)
  async publish(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('definitionId', idPipe) definitionId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<FormVersionResponse> {
    const actor = actorOf(request);
    // The record of the key keeps the id alone: a document is larger than it may hold.
    const { id } = await createOnce(this.idempotency, request, reply, {
      actor,
      routeTemplate: publishDraftRoute.path,
      // Publishing takes no body, so whatever was sent is left out.
      body: null,
      // The version of the draft is part of the request: the same key with another one is refused.
      pathParams: { definitionId, ifMatch: ifMatch ?? '' },
      run: async (tx) => {
        const version = await this.publisher.publishIn(
          tx,
          actor,
          definitionId,
          parseIfMatch(ifMatch),
        );
        return { id: version.id };
      },
      headers: (published) => ({ location: `/api/v1/form-versions/${published.id}` }),
    });
    // Read after the permission check, on the first answer and on a replay alike.
    return this.versions.get(actor, id);
  }
}
