import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthorisedInService } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { toTenderResponse } from '../tendering.commands.js';
import { idParamSchema, type TenderResponse } from '../tendering.contract.js';
import { tenderRequest } from '../tendering.controller.js';
import type { Tender } from '../tendering.model.js';
import {
  type BoqListResponse,
  boqListSchema,
  type BoqQuery,
  boqQuerySchema,
  type CriteriaListResponse,
  criteriaListSchema,
  listBoqRoute,
  listCriteriaRoute,
  type ItemListResponse,
  itemListSchema,
  listItemsRoute,
  MAX_DOCUMENTS,
  replaceItemsRequestSchema,
  replaceItemsRoute,
  type ReplaceItemsRequest,
  MAX_CRITERIA,
  replaceBoqRequestSchema,
  replaceBoqRoute,
  type ReplaceBoqRequest,
  replaceCriteriaRequestSchema,
  replaceCriteriaRoute,
  type ReplaceCriteriaRequest,
} from './package.contract.js';
import { PackageService } from './package.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

const written = (reply: FastifyReply, tender: Tender): TenderResponse => {
  reply.header('etag', formatRowVersionEtag(tender.rowVersion));
  return toTenderResponse(tender);
};

/** HTTP transport of a draft tender's criteria and bill of quantities. */
@Controller()
export class PackageController {
  constructor(
    @Inject(PackageService) private readonly service: PackageService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listCriteriaRoute)
  @AuthorisedInService()
  async criteria(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('tenderId', idPipe) tenderId: string,
  ): Promise<CriteriaListResponse> {
    const { caller, scope } = tenderRequest(request, projectId);
    const rows = await this.database.withScope(scope, (tx) =>
      this.service.criteria(tx, caller, tenderId),
    );
    return criteriaListSchema.parse({
      data: rows,
      page: { limit: MAX_CRITERIA, nextCursor: null },
    });
  }

  @Route(replaceCriteriaRoute)
  @AuthorisedInService()
  async replaceCriteria(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('tenderId', idPipe) tenderId: string,
    @Body(new ZodValidationPipe(replaceCriteriaRequestSchema)) body: ReplaceCriteriaRequest,
  ): Promise<TenderResponse> {
    const { caller, scope } = tenderRequest(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const tender = await this.database.withScope(scope, (tx) =>
      this.service.replaceCriteria(tx, caller, tenderId, { ...body, expectedRowVersion }),
    );
    return written(reply, tender);
  }

  @Route(listBoqRoute)
  @AuthorisedInService()
  async boqItems(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('tenderId', idPipe) tenderId: string,
    @Query(new ZodValidationPipe(boqQuerySchema)) query: BoqQuery,
  ): Promise<BoqListResponse> {
    const { caller, scope } = tenderRequest(request, projectId);
    const page = await this.database.withScope(scope, (tx) =>
      this.service.boqItems(tx, caller, tenderId, { after: query.cursor, limit: query.limit }),
    );
    return boqListSchema.parse({
      data: page.items,
      page: { limit: query.limit, nextCursor: page.next === null ? null : String(page.next) },
    });
  }

  @Route(replaceBoqRoute)
  @AuthorisedInService()
  async replaceBoqItems(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('tenderId', idPipe) tenderId: string,
    @Body(new ZodValidationPipe(replaceBoqRequestSchema)) body: ReplaceBoqRequest,
  ): Promise<TenderResponse> {
    const { caller, scope } = tenderRequest(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const tender = await this.database.withScope(scope, (tx) =>
      this.service.replaceBoqItems(tx, caller, tenderId, { ...body, expectedRowVersion }),
    );
    return written(reply, tender);
  }

  @Route(listItemsRoute)
  @AuthorisedInService()
  async items(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('tenderId', idPipe) tenderId: string,
  ): Promise<ItemListResponse> {
    const { caller, scope } = tenderRequest(request, projectId);
    const rows = await this.database.withScope(scope, (tx) =>
      this.service.documents(tx, caller, tenderId),
    );
    return itemListSchema.parse({
      data: rows,
      page: { limit: MAX_DOCUMENTS, nextCursor: null },
    });
  }

  @Route(replaceItemsRoute)
  @AuthorisedInService()
  async replaceItems(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('tenderId', idPipe) tenderId: string,
    @Body(new ZodValidationPipe(replaceItemsRequestSchema)) body: ReplaceItemsRequest,
  ): Promise<TenderResponse> {
    const { caller, scope } = tenderRequest(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const tender = await this.database.withScope(scope, (tx) =>
      this.service.replaceDocuments(tx, caller, tenderId, { ...body, expectedRowVersion }),
    );
    return written(reply, tender);
  }
}
