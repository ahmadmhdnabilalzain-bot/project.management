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
import { ScanCommands } from './scan-commands.js';
import { companyActorOf } from './company-actor.js';
import { runOnce } from './company-command.js';
import { setNextLink } from './cursor.js';
import {
  type CreatePersonDocument,
  createPersonDocumentSchema,
  type ListPersonDocumentsQuery,
  listPersonDocumentsQuerySchema,
  noBodySchema,
  organisationParamSchema,
  type PatchPersonDocument,
  patchPersonDocumentSchema,
  type PersonDocumentList,
  type PersonDocumentResponse,
  recordParamSchema,
  type RenewPersonDocument,
  renewPersonDocumentSchema,
} from '@pm/contracts';
import { companyPapers } from './documents.resources.js';
import {
  personDocumentRoutes as routes,
  revealDocumentNumberRoute,
  type RevealNumber,
  revealNumberSchema,
} from '@pm/contracts';
import { maskDocumentNumber } from './person-document-number.js';
import { PersonDocumentRevealService, RevealLimitError } from './person-document-reveal.js';
import { PersonDocumentService } from './person-document.service.js';

const organisation = new ZodValidationPipe(organisationParamSchema);
const record = new ZodValidationPipe(recordParamSchema);

/**
 * The idempotency fingerprint is a stored hash of the body. A document number beside guessable
 * dates could be found from it, so the hash covers the mask only.
 */
const masked = <T extends { number?: string | null | undefined }>(body: T) =>
  typeof body.number === 'string' ? { ...body, number: maskDocumentNumber(body.number) } : body;

/**
 * HTTP transport for the documents of a person. `worker:view` opens the door; the permission of the
 * document's family, and `view_health`, are decided on the record by the service.
 */
@Controller()
export class PersonDocumentController {
  constructor(
    @Inject(PersonDocumentService) private readonly service: PersonDocumentService,
    @Inject(PersonDocumentRevealService) private readonly reveals: PersonDocumentRevealService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(ScanCommands) private readonly scans: ScanCommands,
  ) {}

  @Route(routes.list)
  @CompanyRoute()
  @RequirePermission('worker:view', companyPapers)
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('personId', record) personId: string,
    @Query(new ZodValidationPipe(listPersonDocumentsQuerySchema)) query: ListPersonDocumentsQuery,
  ): Promise<PersonDocumentList> {
    const list = await this.service.list(companyActorOf(request), personId, query);
    setNextLink(reply, request.url, query, list.page.nextCursor);
    return list;
  }

  @Route(routes.get)
  @CompanyRoute()
  @RequirePermission('worker:view', companyPapers)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('personId', record) personId: string,
    @Param('documentId', record) documentId: string,
  ): Promise<PersonDocumentResponse> {
    const found = await this.service.get(companyActorOf(request), personId, documentId);
    reply.header('etag', formatRowVersionEtag(found.rowVersion));
    return found;
  }

  @Route(routes.create)
  @CompanyRoute()
  @RequirePermission('worker:view', companyPapers)
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Param('personId', record) personId: string,
    @Body(new ZodValidationPipe(createPersonDocumentSchema)) body: CreatePersonDocument,
  ): Promise<PersonDocumentResponse> {
    const actor = companyActorOf(request);
    const pathParams = { organisationId, personId };
    return runOnce(
      this.idempotency,
      actor,
      request,
      reply,
      { route: routes.create, pathParams, body: masked(body), status: 201 },
      (tx) => this.service.authoriseCreate(tx, actor, personId, body.documentTypeId),
      (tx) => this.service.createIn(tx, actor, personId, body),
    );
  }

  @Route(routes.patch)
  @CompanyRoute()
  @RequirePermission('worker:view', companyPapers)
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('personId', record) personId: string,
    @Param('documentId', record) documentId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(patchPersonDocumentSchema)) body: PatchPersonDocument,
  ): Promise<PersonDocumentResponse> {
    const changed = await this.service.update(
      companyActorOf(request),
      personId,
      documentId,
      parseIfMatch(ifMatch),
      body,
    );
    reply.header('etag', formatRowVersionEtag(changed.rowVersion));
    return changed;
  }

  @Route(routes.submit)
  @CompanyRoute()
  @RequirePermission('worker:view', companyPapers)
  async submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Param('personId', record) personId: string,
    @Param('documentId', record) documentId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(noBodySchema)) _body: unknown,
  ): Promise<PersonDocumentResponse> {
    const actor = companyActorOf(request);
    const expected = parseIfMatch(ifMatch);
    const pathParams = { organisationId, personId, documentId };
    return runOnce(
      this.idempotency,
      actor,
      request,
      reply,
      { route: routes.submit, pathParams, body: {}, status: 200 },
      (tx) => this.service.authorise(tx, actor, personId, documentId, 'edit'),
      (tx) => this.service.submitIn(tx, actor, personId, documentId, expected),
    );
  }

  @Route(routes.archive)
  @CompanyRoute()
  @RequirePermission('worker:view', companyPapers)
  async archive(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Param('personId', record) personId: string,
    @Param('documentId', record) documentId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(noBodySchema)) _body: unknown,
  ): Promise<PersonDocumentResponse> {
    const actor = companyActorOf(request);
    const expected = parseIfMatch(ifMatch);
    const pathParams = { organisationId, personId, documentId };
    return runOnce(
      this.idempotency,
      actor,
      request,
      reply,
      { route: routes.archive, pathParams, body: {}, status: 200 },
      (tx) => this.service.authorise(tx, actor, personId, documentId, 'edit'),
      (tx) => this.service.archiveIn(tx, actor, personId, documentId, expected),
    );
  }

  @Route(routes.remove)
  @CompanyRoute()
  @RequirePermission('worker:view', companyPapers)
  async remove(
    @Req() request: FastifyRequest,
    @Param('personId', record) personId: string,
    @Param('documentId', record) documentId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<{ documentId: string }> {
    const actor = companyActorOf(request);
    const removal = this.service.remove(actor, personId, documentId, parseIfMatch(ifMatch));
    return this.scans.thenPurge(actor, removal);
  }

  @Route(revealDocumentNumberRoute)
  // Reads a value, so it answers as a read does.
  @HttpCode(200)
  @CompanyRoute()
  @RequirePermission('worker:view_identity', companyPapers)
  async reveal(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('personId', record) personId: string,
    @Param('documentId', record) documentId: string,
    @Body(new ZodValidationPipe(revealNumberSchema)) body: RevealNumber,
  ): Promise<{ number: string }> {
    void reply.header('cache-control', 'no-store');
    try {
      return await this.reveals.reveal(
        companyActorOf(request),
        personId,
        documentId,
        body.reasonCode,
      );
    } catch (error) {
      if (error instanceof RevealLimitError) {
        void reply.header('retry-after', String(error.retryAfterSeconds));
      }
      throw error;
    }
  }

  @Route(routes.renew)
  @CompanyRoute()
  @RequirePermission('worker:view', companyPapers)
  async renew(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Param('personId', record) personId: string,
    @Param('documentId', record) documentId: string,
    @Body(new ZodValidationPipe(renewPersonDocumentSchema)) body: RenewPersonDocument,
  ): Promise<PersonDocumentResponse> {
    const actor = companyActorOf(request);
    const pathParams = { organisationId, personId, documentId };
    return runOnce(
      this.idempotency,
      actor,
      request,
      reply,
      { route: routes.renew, pathParams, body: masked(body), status: 201 },
      (tx) => this.service.authorise(tx, actor, personId, documentId, 'create'),
      (tx) => this.service.renewIn(tx, actor, personId, documentId, body),
    );
  }
}
