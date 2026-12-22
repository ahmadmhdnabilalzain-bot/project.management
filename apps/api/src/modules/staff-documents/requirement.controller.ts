import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CompanyRoute, RequirePermission, RequireReference } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { callerOf } from './caller.js';
import { setNextLink } from './cursor.js';
import { idempotentRequestOf } from './idempotent-request.js';
import { RequirementService } from './requirement.service.js';
import {
  type CreateRequirement,
  createRequirementSchema,
  idParamSchema,
  type ListRequirementsQuery,
  listRequirementsQuerySchema,
  type PatchRequirement,
  patchRequirementSchema,
  type RequirementListResponse,
  type RequirementWriteResponse,
} from './staff-documents.contract.js';
import { readReference } from './staff-documents.resources.js';
import {
  createRequirementRoute,
  deleteRequirementRoute,
  listRequirementsRoute,
  patchRequirementRoute,
} from './staff-documents.routes.js';

const requirementId = new ZodValidationPipe(idParamSchema);

/** HTTP transport for the required-documents matrix. */
@Controller()
export class RequirementController {
  constructor(@Inject(RequirementService) private readonly service: RequirementService) {}

  @Route(listRequirementsRoute)
  @RequireReference('document_requirement:view')
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Query(new ZodValidationPipe(listRequirementsQuerySchema)) query: ListRequirementsQuery,
  ): Promise<RequirementListResponse> {
    const result = await this.service.list(callerOf(request), query);
    setNextLink(reply, request.url, query, result.page.nextCursor);
    return result;
  }

  @Route(createRequirementRoute)
  @CompanyRoute({ visibleTo: 'document_requirement:view' })
  @RequirePermission('document_requirement:edit', readReference)
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body(new ZodValidationPipe(createRequirementSchema)) body: CreateRequirement,
  ): Promise<RequirementWriteResponse> {
    const caller = callerOf(request);
    const created = await this.service.create(
      caller,
      idempotentRequestOf(request, caller, createRequirementRoute, body),
      body,
    );
    reply.status(201).header('etag', formatRowVersionEtag(created.rowVersion));
    return created;
  }

  @Route(patchRequirementRoute)
  @CompanyRoute({ visibleTo: 'document_requirement:view' })
  @RequirePermission('document_requirement:edit', readReference)
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('requirementId', requirementId) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(patchRequirementSchema)) body: PatchRequirement,
  ): Promise<RequirementWriteResponse> {
    return this.write(request, reply, id, ifMatch, body);
  }

  @Route(deleteRequirementRoute)
  @CompanyRoute({ visibleTo: 'document_requirement:view' })
  @RequirePermission('document_requirement:edit', readReference)
  async deactivate(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('requirementId', requirementId) id: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<RequirementWriteResponse> {
    return this.write(request, reply, id, ifMatch, { active: false });
  }

  private async write(
    request: FastifyRequest,
    reply: FastifyReply,
    id: string,
    ifMatch: string | undefined,
    patch: PatchRequirement,
  ): Promise<RequirementWriteResponse> {
    const result = await this.service.update(callerOf(request), id, parseIfMatch(ifMatch), patch);
    reply.header('etag', formatRowVersionEtag(result.rowVersion));
    return result;
  }
}
