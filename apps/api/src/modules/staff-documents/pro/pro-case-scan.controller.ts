import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type CompleteScan,
  completeScanSchema,
  type CreateScan,
  createScanSchema,
  organisationParamSchema,
  proCaseParamSchema,
  proCaseScanRoutes as routes,
  recordParamSchema,
  type RemovedScanResponse,
  type ScanLinkResponse,
  type ScanListResponse,
  type ScanResponse,
  type ScanSlotResponse,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CompanyRoute, RequirePermission, TakesACopy } from '../../../platform/authz/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { companyActorOf } from '../company-actor.js';
import { companyPapers } from '../documents.resources.js';
import { ScanCommands } from '../scan-commands.js';
import { ProCasePapersService } from './pro-case-papers.service.js';

const organisation = new ZodValidationPipe(organisationParamSchema);
const caseParam = new ZodValidationPipe(proCaseParamSchema);
const record = new ZodValidationPipe(recordParamSchema);

/** HTTP transport for the files of the papers a PRO case names. */
@Controller()
export class ProCaseScanController {
  constructor(
    @Inject(ScanCommands) private readonly commands: ScanCommands,
    @Inject(ProCasePapersService) private readonly papers: ProCasePapersService,
  ) {}

  @Route(routes.list)
  @CompanyRoute()
  @RequirePermission('pro_case:process', companyPapers)
  async list(
    @Req() request: FastifyRequest,
    @Param('caseId', caseParam) caseId: string,
    @Param('itemId', record) itemId: string,
  ): Promise<ScanListResponse> {
    const actor = companyActorOf(request);
    return this.commands.list(actor, await this.papers.ofItem(actor, caseId, itemId));
  }

  @Route(routes.create)
  @CompanyRoute()
  @RequirePermission('pro_case:process', companyPapers)
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Param('caseId', caseParam) caseId: string,
    @Param('itemId', record) itemId: string,
    @Body(new ZodValidationPipe(createScanSchema)) body: CreateScan,
  ): Promise<ScanSlotResponse> {
    const actor = companyActorOf(request);
    const http = {
      request,
      reply,
      route: routes.create,
      pathParams: { organisationId, caseId, itemId },
    };
    return this.commands.create(actor, await this.papers.ofItem(actor, caseId, itemId), http, body);
  }

  @Route(routes.complete)
  @HttpCode(200)
  @CompanyRoute()
  @RequirePermission('pro_case:process', companyPapers)
  async complete(
    @Req() request: FastifyRequest,
    @Param('caseId', caseParam) caseId: string,
    @Param('itemId', record) itemId: string,
    @Param('scanId', record) scanId: string,
    @Body(new ZodValidationPipe(completeScanSchema)) body: CompleteScan,
  ): Promise<ScanResponse> {
    const actor = companyActorOf(request);
    const document = await this.papers.ofItem(actor, caseId, itemId);
    return this.commands.complete(actor, document, scanId, body.sha256);
  }

  /** The case is the reason, so none is asked; the opening counts as a reveal all the same. */
  @Route(routes.link)
  @TakesACopy()
  @HttpCode(200)
  @CompanyRoute()
  @RequirePermission('pro_case:process', companyPapers)
  async link(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('caseId', caseParam) caseId: string,
    @Param('itemId', record) itemId: string,
    @Param('scanId', record) scanId: string,
  ): Promise<ScanLinkResponse> {
    void reply.header('cache-control', 'no-store');
    const actor = companyActorOf(request);
    return this.commands.link(actor, await this.papers.ofItem(actor, caseId, itemId), scanId);
  }

  @Route(routes.remove)
  @CompanyRoute()
  @RequirePermission('pro_case:process', companyPapers)
  async remove(
    @Req() request: FastifyRequest,
    @Param('caseId', caseParam) caseId: string,
    @Param('itemId', record) itemId: string,
    @Param('scanId', record) scanId: string,
  ): Promise<RemovedScanResponse> {
    const actor = companyActorOf(request);
    return this.commands.remove(actor, await this.papers.ofItem(actor, caseId, itemId), scanId);
  }
}
