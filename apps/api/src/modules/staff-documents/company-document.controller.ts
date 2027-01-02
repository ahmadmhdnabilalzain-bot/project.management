import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CompanyRoute, RequirePermission } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { ScanCommands } from './scan-commands.js';
import { companyActorOf } from './company-actor.js';
import { runOnce } from './company-command.js';
import { CompanyDocumentService } from './company-document.service.js';
import { setNextLink } from './cursor.js';
import {
  type CompanyDocumentList,
  type CompanyDocumentResponse,
  type CreateCompanyDocument,
  createCompanyDocumentSchema,
  type ListCompanyDocumentsQuery,
  listCompanyDocumentsQuerySchema,
  noBodySchema,
  organisationParamSchema,
  type PatchCompanyDocument,
  patchCompanyDocumentSchema,
  recordParamSchema,
  type RenewCompanyDocument,
  renewCompanyDocumentSchema,
} from '@pm/contracts';
import { companyPapers } from './documents.resources.js';
import { companyDocumentRoutes as routes } from '@pm/contracts';

const organisation = new ZodValidationPipe(organisationParamSchema);
const record = new ZodValidationPipe(recordParamSchema);

/** HTTP transport for a company's own documents. */
@Controller()
export class CompanyDocumentController {
  constructor(
    @Inject(CompanyDocumentService) private readonly service: CompanyDocumentService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(ScanCommands) private readonly scans: ScanCommands,
  ) {}

  @Route(routes.list)
  @CompanyRoute()
  @RequirePermission('company_document:view', companyPapers)
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Query(new ZodValidationPipe(listCompanyDocumentsQuerySchema)) query: ListCompanyDocumentsQuery,
  ): Promise<CompanyDocumentList> {
    const list = await this.service.list(companyActorOf(request), query);
    setNextLink(reply, request.url, query, list.page.nextCursor);
    return list;
  }

  @Route(routes.get)
  @CompanyRoute()
  @RequirePermission('company_document:view', companyPapers)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('documentId', record) documentId: string,
  ): Promise<CompanyDocumentResponse> {
    const found = await this.service.get(companyActorOf(request), documentId);
    reply.header('etag', formatRowVersionEtag(found.rowVersion));
    return found;
  }

  @Route(routes.create)
  @CompanyRoute()
  @RequirePermission('company_document:create', companyPapers)
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Body(new ZodValidationPipe(createCompanyDocumentSchema)) body: CreateCompanyDocument,
  ): Promise<CompanyDocumentResponse> {
    const actor = companyActorOf(request);
    return runOnce(
      this.idempotency,
      actor,
      request,
      reply,
      { route: routes.create, pathParams: { organisationId }, body, status: 201 },
      () => Promise.resolve(),
      (tx) => this.service.createIn(tx, actor, body),
    );
  }

  @Route(routes.patch)
  @CompanyRoute()
  @RequirePermission('company_document:edit', companyPapers)
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('documentId', record) documentId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(patchCompanyDocumentSchema)) body: PatchCompanyDocument,
  ): Promise<CompanyDocumentResponse> {
    const changed = await this.service.update(
      companyActorOf(request),
      documentId,
      parseIfMatch(ifMatch),
      body,
    );
    reply.header('etag', formatRowVersionEtag(changed.rowVersion));
    return changed;
  }

  @Route(routes.submit)
  @CompanyRoute()
  @RequirePermission('company_document:edit', companyPapers)
  async submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Param('documentId', record) documentId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(noBodySchema)) _body: unknown,
  ): Promise<CompanyDocumentResponse> {
    const actor = companyActorOf(request);
    const expected = parseIfMatch(ifMatch);
    return runOnce(
      this.idempotency,
      actor,
      request,
      reply,
      { route: routes.submit, pathParams: { organisationId, documentId }, body: {}, status: 200 },
      (tx) => this.service.find(tx, documentId),
      (tx) => this.service.submitIn(tx, actor, documentId, expected),
    );
  }

  @Route(routes.archive)
  @CompanyRoute()
  @RequirePermission('company_document:edit', companyPapers)
  async archive(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Param('documentId', record) documentId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(noBodySchema)) _body: unknown,
  ): Promise<CompanyDocumentResponse> {
    const actor = companyActorOf(request);
    const expected = parseIfMatch(ifMatch);
    return runOnce(
      this.idempotency,
      actor,
      request,
      reply,
      { route: routes.archive, pathParams: { organisationId, documentId }, body: {}, status: 200 },
      (tx) => this.service.find(tx, documentId),
      (tx) => this.service.archiveIn(tx, actor, documentId, expected),
    );
  }

  @Route(routes.remove)
  @CompanyRoute()
  @RequirePermission('company_document:edit', companyPapers)
  async remove(
    @Req() request: FastifyRequest,
    @Param('documentId', record) documentId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<{ documentId: string }> {
    const actor = companyActorOf(request);
    const removal = this.service.remove(actor, documentId, parseIfMatch(ifMatch));
    return this.scans.thenPurge(actor, removal);
  }

  @Route(routes.renew)
  @CompanyRoute()
  @RequirePermission('company_document:create', companyPapers)
  async renew(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Param('documentId', record) documentId: string,
    @Body(new ZodValidationPipe(renewCompanyDocumentSchema)) body: RenewCompanyDocument,
  ): Promise<CompanyDocumentResponse> {
    const actor = companyActorOf(request);
    return runOnce(
      this.idempotency,
      actor,
      request,
      reply,
      { route: routes.renew, pathParams: { organisationId, documentId }, body, status: 201 },
      (tx) => this.service.find(tx, documentId),
      (tx) => this.service.renewIn(tx, actor, documentId, body),
    );
  }
}
