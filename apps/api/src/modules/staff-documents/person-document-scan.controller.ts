import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type CompleteScan,
  completeScanSchema,
  type CreateScan,
  createScanSchema,
  organisationParamSchema,
  type PersonScanLinkRequest,
  personScanLinkRequestSchema,
  personScanRoutes as routes,
  recordParamSchema,
  type RemovedScanResponse,
  type ScanLinkResponse,
  type ScanListResponse,
  type ScanResponse,
  type ScanSlotResponse,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CompanyRoute, RequirePermission, TakesACopy } from '../../platform/authz/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { companyActorOf } from './company-actor.js';
import { companyPapers } from './documents.resources.js';
import { ScanCommands } from './scan-commands.js';
import { ScanDocuments } from './scan-documents.js';

const organisation = new ZodValidationPipe(organisationParamSchema);
const record = new ZodValidationPipe(recordParamSchema);

/** HTTP transport for the files of a person’s document. */
@Controller()
export class PersonDocumentScanController {
  constructor(
    @Inject(ScanCommands) private readonly commands: ScanCommands,
    @Inject(ScanDocuments) private readonly documents: ScanDocuments,
  ) {}

  @Route(routes.list)
  @CompanyRoute()
  @RequirePermission('worker:view', companyPapers)
  list(
    @Req() request: FastifyRequest,
    @Param('personId', record) personId: string,
    @Param('documentId', record) documentId: string,
  ): Promise<ScanListResponse> {
    const actor = companyActorOf(request);
    return this.commands.list(actor, this.documents.ofPerson(actor, personId, documentId));
  }

  @Route(routes.create)
  @CompanyRoute()
  @RequirePermission('worker:view', companyPapers)
  create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisation) organisationId: string,
    @Param('personId', record) personId: string,
    @Param('documentId', record) documentId: string,
    @Body(new ZodValidationPipe(createScanSchema)) body: CreateScan,
  ): Promise<ScanSlotResponse> {
    const actor = companyActorOf(request);
    const http = {
      request,
      reply,
      route: routes.create,
      pathParams: { organisationId, personId, documentId },
    };
    return this.commands.create(
      actor,
      this.documents.ofPerson(actor, personId, documentId),
      http,
      body,
    );
  }

  @Route(routes.complete)
  @HttpCode(200)
  @CompanyRoute()
  @RequirePermission('worker:view', companyPapers)
  complete(
    @Req() request: FastifyRequest,
    @Param('personId', record) personId: string,
    @Param('documentId', record) documentId: string,
    @Param('scanId', record) scanId: string,
    @Body(new ZodValidationPipe(completeScanSchema)) body: CompleteScan,
  ): Promise<ScanResponse> {
    const actor = companyActorOf(request);
    return this.commands.complete(
      actor,
      this.documents.ofPerson(actor, personId, documentId),
      scanId,
      body.sha256,
    );
  }

  @Route(routes.link)
  @TakesACopy()
  @HttpCode(200)
  @CompanyRoute()
  // A scan shows what the number shows, and more: the permission of a reveal.
  @RequirePermission('worker:view_identity', companyPapers)
  link(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('personId', record) personId: string,
    @Param('documentId', record) documentId: string,
    @Param('scanId', record) scanId: string,
    @Body(new ZodValidationPipe(personScanLinkRequestSchema)) body: PersonScanLinkRequest,
  ): Promise<ScanLinkResponse> {
    void reply.header('cache-control', 'no-store');
    const actor = companyActorOf(request);
    const document = this.documents.ofPerson(actor, personId, documentId);
    return this.commands.link(actor, document, scanId, body.reasonCode);
  }

  @Route(routes.remove)
  @CompanyRoute()
  @RequirePermission('worker:view', companyPapers)
  remove(
    @Req() request: FastifyRequest,
    @Param('personId', record) personId: string,
    @Param('documentId', record) documentId: string,
    @Param('scanId', record) scanId: string,
  ): Promise<RemovedScanResponse> {
    const actor = companyActorOf(request);
    return this.commands.remove(
      actor,
      this.documents.ofPerson(actor, personId, documentId),
      scanId,
    );
  }
}
