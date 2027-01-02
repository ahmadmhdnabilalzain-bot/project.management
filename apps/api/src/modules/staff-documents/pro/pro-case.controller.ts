import {
  type ListProCasesQuery,
  listProCasesQuerySchema,
  organisationParamSchema,
  type ProCaseCommand,
  type ProCaseCommandBody,
  proCaseCommandParamSchema,
  proCaseCommandSchema,
  type ProCaseDetailResponse,
  type ProCaseList,
  proCaseParamSchema,
  type ProCaseResponse,
  proCaseRoutes as routes,
  recordParamSchema,
  type ShareWithPro,
  shareWithProSchema,
} from '@pm/contracts';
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
import { CompanyRoute, RequirePermission } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../../platform/idempotency/index.js';
import { type CompanyActor, companyActorOf } from '../company-actor.js';
import { runOnce } from '../company-command.js';
import { setNextLink } from '../cursor.js';
import { companyPapers } from '../documents.resources.js';
import { caseResponse } from './pro-case.reads.js';
import { ProCaseShareService } from './pro-case-share.service.js';
import { ProCaseService } from './pro-case.service.js';

const organisation = new ZodValidationPipe(organisationParamSchema);
const record = new ZodValidationPipe(recordParamSchema);

type Subject = Awaited<ReturnType<ProCaseShareService['ofCompany']>>;

/** HTTP transport for the PRO cases of a company. */
@Controller()
export class ProCaseController {
  constructor(
    @Inject(ProCaseService) private readonly cases: ProCaseService,
    @Inject(ProCaseShareService) private readonly shares: ProCaseShareService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(routes.sharePersonDocument)
  @CompanyRoute()
  @RequirePermission('pro_case:create', companyPapers)
  sharePersonDocument(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Param('personId', record) personId: string,
    @Param('documentId', record) documentId: string,
    @Body(new ZodValidationPipe(shareWithProSchema)) body: ShareWithPro,
  ): Promise<ProCaseResponse> {
    const actor = companyActorOf(request);
    return this.share(
      actor,
      request,
      reply,
      routes.sharePersonDocument,
      { organisationId, personId, documentId },
      body,
      (tx) => this.shares.ofPerson(tx, actor, personId, documentId),
    );
  }

  @Route(routes.shareCompanyDocument)
  @CompanyRoute()
  @RequirePermission('pro_case:create', companyPapers)
  shareCompanyDocument(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Param('documentId', record) documentId: string,
    @Body(new ZodValidationPipe(shareWithProSchema)) body: ShareWithPro,
  ): Promise<ProCaseResponse> {
    const actor = companyActorOf(request);
    return this.share(
      actor,
      request,
      reply,
      routes.shareCompanyDocument,
      { organisationId, documentId },
      body,
      (tx) => this.shares.ofCompany(tx, documentId),
    );
  }

  @Route(routes.list)
  @CompanyRoute()
  @RequirePermission('pro_case:view', companyPapers)
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Query(new ZodValidationPipe(listProCasesQuerySchema)) query: ListProCasesQuery,
  ): Promise<ProCaseList> {
    const list = await this.cases.list(companyActorOf(request), query);
    setNextLink(reply, request.url, query, list.page.nextCursor);
    return list;
  }

  @Route(routes.get)
  @CompanyRoute()
  @RequirePermission('pro_case:view', companyPapers)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('caseId', new ZodValidationPipe(proCaseParamSchema)) caseId: string,
  ): Promise<ProCaseDetailResponse> {
    const detail = await this.cases.get(companyActorOf(request), caseId);
    void reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  /** Who may make which move is the service's to say: the PRO works a case, the company cancels. */
  @Route(routes.command)
  @HttpCode(200)
  @CompanyRoute()
  @RequirePermission('pro_case:view', companyPapers)
  command(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Param('caseId', new ZodValidationPipe(proCaseParamSchema)) caseId: string,
    @Param('command', new ZodValidationPipe(proCaseCommandParamSchema)) command: ProCaseCommand,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(proCaseCommandSchema)) body: ProCaseCommandBody,
  ): Promise<ProCaseResponse> {
    const actor = companyActorOf(request);
    const expected = parseIfMatch(ifMatch);
    return runOnce(
      this.idempotency,
      actor,
      request,
      reply,
      {
        route: routes.command,
        pathParams: { organisationId, caseId, command },
        body: { ...body, expected },
        status: 200,
      },
      (tx) => this.cases.find(tx, actor, caseId),
      (tx) => this.cases.commandIn(tx, actor, caseId, command, expected, body.note),
    );
  }

  private share(
    actor: CompanyActor,
    request: FastifyRequest,
    reply: FastifyReply,
    route: typeof routes.sharePersonDocument,
    pathParams: Readonly<Record<string, string>>,
    body: ShareWithPro,
    subjectOf: (tx: TenantTransaction) => Promise<Subject>,
  ): Promise<ProCaseResponse> {
    let created = false;
    return runOnce(
      this.idempotency,
      actor,
      request,
      reply,
      { route, pathParams, body, status: () => (created ? 201 : 200) },
      subjectOf,
      async (tx) => {
        const shared = await this.shares.shareIn(tx, actor, await subjectOf(tx), body);
        created = shared.created;
        return caseResponse(tx, shared.row);
      },
    );
  }
}
