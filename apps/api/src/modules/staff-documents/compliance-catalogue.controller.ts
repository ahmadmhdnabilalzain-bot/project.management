import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CompanyRoute, RequirePermission, RequireReference } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { callerOf } from './caller.js';
import { setNextLink } from './cursor.js';
import { DocumentTypeService } from './document-type.service.js';
import { idempotentRequestOf } from './idempotent-request.js';
import {
  type CreateDocumentType,
  createDocumentTypeSchema,
  type DocumentTypeListResponse,
  type DocumentTypeResponse,
  idParamSchema,
  type ListDocumentTypesQuery,
  listDocumentTypesQuerySchema,
  type ListStaffRolesQuery,
  listStaffRolesQuerySchema,
  type PatchDocumentType,
  patchDocumentTypeSchema,
  type StaffRoleListResponse,
} from './staff-documents.contract.js';
import { readReference } from './staff-documents.resources.js';
import { StaffRoleService } from './staff-role.service.js';
import {
  createDocumentTypeRoute,
  listDocumentTypesRoute,
  listStaffRolesRoute,
  patchDocumentTypeRoute,
} from './staff-documents.routes.js';

/** HTTP transport for the document types and staff roles. */
@Controller()
export class ComplianceCatalogueController {
  constructor(
    @Inject(DocumentTypeService) private readonly types: DocumentTypeService,
    @Inject(StaffRoleService) private readonly roles: StaffRoleService,
  ) {}

  @Route(listDocumentTypesRoute)
  @RequireReference('document_type:view')
  async listTypes(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Query(new ZodValidationPipe(listDocumentTypesQuerySchema)) query: ListDocumentTypesQuery,
  ): Promise<DocumentTypeListResponse> {
    const result = await this.types.list(callerOf(request), query);
    setNextLink(reply, request.url, query, result.page.nextCursor);
    return result;
  }

  @Route(createDocumentTypeRoute)
  @CompanyRoute({ visibleTo: 'document_type:view' })
  @RequirePermission('document_type:edit', readReference)
  async createType(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body(new ZodValidationPipe(createDocumentTypeSchema)) body: CreateDocumentType,
  ): Promise<DocumentTypeResponse> {
    const caller = callerOf(request);
    const created = await this.types.create(
      caller,
      idempotentRequestOf(request, caller, createDocumentTypeRoute, body),
      body,
    );
    reply.status(201).header('etag', formatRowVersionEtag(created.rowVersion));
    return created;
  }

  @Route(patchDocumentTypeRoute)
  @CompanyRoute({ visibleTo: 'document_type:view' })
  @RequirePermission('document_type:edit', readReference)
  async updateType(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('documentTypeId', new ZodValidationPipe(idParamSchema)) documentTypeId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(patchDocumentTypeSchema)) body: PatchDocumentType,
  ): Promise<DocumentTypeResponse> {
    const updated = await this.types.update(
      callerOf(request),
      documentTypeId,
      parseIfMatch(ifMatch),
      body,
    );
    reply.header('etag', formatRowVersionEtag(updated.rowVersion));
    return updated;
  }

  @Route(listStaffRolesRoute)
  @RequireReference('document_requirement:view')
  async listRoles(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Query(new ZodValidationPipe(listStaffRolesQuerySchema)) query: ListStaffRolesQuery,
  ): Promise<StaffRoleListResponse> {
    const result = await this.roles.list(callerOf(request), query);
    setNextLink(reply, request.url, query, result.page.nextCursor);
    return result;
  }
}
