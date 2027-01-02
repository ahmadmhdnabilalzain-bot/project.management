import { Body, Controller, Headers, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type AssignProCase,
  assignProCaseSchema,
  organisationParamSchema,
  type ProCaseItemResponse,
  proCaseParamSchema,
  type ProCaseResponse,
  proCaseWorkRoutes as routes,
  type ProCompanyRenewal,
  proCompanyRenewalSchema,
  type ProList,
  type ProPersonRenewal,
  proPersonRenewalSchema,
  type RemoveProCaseItem,
  removeProCaseItemSchema,
  recordParamSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CompanyRoute, RequirePermission } from '../../../platform/authz/index.js';
import { parseIfMatch } from '../../../platform/concurrency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../../platform/idempotency/index.js';
import { companyActorOf } from '../company-actor.js';
import { runOnce } from '../company-command.js';
import { companyPapers } from '../documents.resources.js';
import { withMaskedNumber } from '../person-document-number.js';
import { ProCaseAssignmentService } from './pro-case-assignment.service.js';
import { ProCasePapersService } from './pro-case-papers.service.js';
import { ProCaseRemovalService } from './pro-case-removal.service.js';
import { ProCaseService } from './pro-case.service.js';

const organisation = new ZodValidationPipe(organisationParamSchema);
const caseParam = new ZodValidationPipe(proCaseParamSchema);
const record = new ZodValidationPipe(recordParamSchema);

/** HTTP transport for who works a PRO case, and the renewals the PRO uploads on it. */
@Controller()
export class ProCaseWorkController {
  constructor(
    @Inject(ProCaseService) private readonly cases: ProCaseService,
    @Inject(ProCasePapersService) private readonly papers: ProCasePapersService,
    @Inject(ProCaseAssignmentService) private readonly assignment: ProCaseAssignmentService,
    @Inject(ProCaseRemovalService) private readonly removal: ProCaseRemovalService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(routes.listPros)
  @CompanyRoute()
  @RequirePermission('pro_case:assign', companyPapers)
  listPros(@Req() request: FastifyRequest): Promise<ProList> {
    return this.assignment.pros(companyActorOf(request));
  }

  @Route(routes.assign)
  @HttpCode(200)
  @CompanyRoute()
  @RequirePermission('pro_case:assign', companyPapers)
  assign(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Param('caseId', caseParam) caseId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(assignProCaseSchema)) body: AssignProCase,
  ): Promise<ProCaseResponse> {
    const actor = companyActorOf(request);
    const expected = parseIfMatch(ifMatch);
    return runOnce(
      this.idempotency,
      actor,
      request,
      reply,
      {
        route: routes.assign,
        pathParams: { organisationId, caseId },
        body: { ...body, expected },
        status: 200,
      },
      (tx) => this.cases.find(tx, actor, caseId),
      (tx) => this.assignment.assignIn(tx, actor, caseId, body.proUserId, expected),
    );
  }

  @Route(routes.removeItem)
  @HttpCode(200)
  @CompanyRoute()
  @RequirePermission('pro_case:assign', companyPapers)
  removeItem(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Param('caseId', caseParam) caseId: string,
    @Param('itemId', record) itemId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(removeProCaseItemSchema)) body: RemoveProCaseItem,
  ): Promise<ProCaseResponse> {
    const actor = companyActorOf(request);
    const expected = parseIfMatch(ifMatch);
    return runOnce(
      this.idempotency,
      actor,
      request,
      reply,
      {
        route: routes.removeItem,
        pathParams: { organisationId, caseId, itemId },
        body: { ...body, expected },
        status: 200,
      },
      (tx) => this.cases.find(tx, actor, caseId),
      (tx) => this.removal.removeIn(tx, actor, caseId, itemId, expected, body.reason),
    );
  }

  @Route(routes.renewPerson)
  @CompanyRoute()
  @RequirePermission('pro_case:process', companyPapers)
  renewPerson(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Param('caseId', caseParam) caseId: string,
    @Param('itemId', record) itemId: string,
    @Body(new ZodValidationPipe(proPersonRenewalSchema)) body: ProPersonRenewal,
  ): Promise<ProCaseItemResponse> {
    const actor = companyActorOf(request);
    return runOnce(
      this.idempotency,
      actor,
      request,
      reply,
      {
        route: routes.renewPerson,
        pathParams: { organisationId, caseId, itemId },
        body: withMaskedNumber(body),
        status: 201,
      },
      (tx) => this.papers.find(tx, actor, caseId, itemId),
      (tx) => this.papers.renewPersonIn(tx, actor, caseId, itemId, body),
    );
  }

  @Route(routes.renewCompany)
  @CompanyRoute()
  @RequirePermission('pro_case:process', companyPapers)
  renewCompany(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Param('caseId', caseParam) caseId: string,
    @Param('itemId', record) itemId: string,
    @Body(new ZodValidationPipe(proCompanyRenewalSchema)) body: ProCompanyRenewal,
  ): Promise<ProCaseItemResponse> {
    const actor = companyActorOf(request);
    return runOnce(
      this.idempotency,
      actor,
      request,
      reply,
      {
        route: routes.renewCompany,
        pathParams: { organisationId, caseId, itemId },
        body,
        status: 201,
      },
      (tx) => this.papers.find(tx, actor, caseId, itemId),
      (tx) => this.papers.renewCompanyIn(tx, actor, caseId, itemId, body),
    );
  }
}
