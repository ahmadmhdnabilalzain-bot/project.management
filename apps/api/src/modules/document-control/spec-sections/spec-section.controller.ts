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
import {
  createSpecSectionRequestSchema,
  createSpecSectionRoute,
  type CreateSpecSectionRequest,
  importSpecSectionsRequestSchema,
  importSpecSectionsRoute,
  type ImportSpecSectionsRequest,
  listSpecSectionsQuerySchema,
  listSpecSectionsRoute,
  type ListSpecSectionsQuery,
  type SpecSection,
  type SpecSectionImport,
  type SpecSectionPage,
  updateSpecSectionRequestSchema,
  updateSpecSectionRoute,
  type UpdateSpecSectionRequest,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, RequirePermission } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { registerResource } from '../register/drawing.resource.js';
import { contextOf } from '../submittals/submittal.controller.js';
import type { SubmittalCaller } from '../submittals/submittal.model.js';
import { submittalRouteResource } from '../submittals/submittal.resource.js';
import { assertMayMaintainIndex } from './spec-section.maintainers.js';
import { SpecSectionService } from './spec-section.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

function maintainerOf(request: FastifyRequest, projectId: string): SubmittalCaller {
  assertMayMaintainIndex(getRequestPrincipal(request));
  return contextOf(request, projectId).caller;
}

/**
 * HTTP transport of the specification index. Whoever reads submittals reads it; a manager of the
 * drawing register (client request CR-14) of a maintaining company changes it.
 */
@Controller()
export class SpecSectionController {
  constructor(
    @Inject(SpecSectionService) private readonly sections: SpecSectionService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listSpecSectionsRoute)
  @RequirePermission('submittal:view', submittalRouteResource('submittal:view'))
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listSpecSectionsQuerySchema)) query: ListSpecSectionsQuery,
  ): Promise<SpecSectionPage> {
    const { caller, access } = contextOf(request, projectId);
    return this.scoped(caller, projectId, (tx) =>
      this.sections.list(tx, caller, projectId, access, query),
    );
  }

  @Route(createSpecSectionRoute)
  @RequirePermission('drawing:manage_register', registerResource)
  async create(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createSpecSectionRequestSchema)) body: CreateSpecSectionRequest,
  ): Promise<SpecSection> {
    const caller = maintainerOf(request, projectId);
    return this.scoped(caller, projectId, (tx) =>
      this.sections.create(tx, caller, projectId, body),
    );
  }

  @Route(updateSpecSectionRoute)
  @RequirePermission('drawing:manage_register', registerResource)
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('sectionId', idPipe) sectionId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateSpecSectionRequestSchema)) body: UpdateSpecSectionRequest,
  ): Promise<SpecSection> {
    const caller = maintainerOf(request, projectId);
    const expected = parseIfMatch(ifMatch);
    const section = await this.scoped(caller, projectId, (tx) =>
      this.sections.update(tx, caller, projectId, sectionId, body, expected),
    );
    void reply.header('etag', formatRowVersionEtag(section.rowVersion));
    return section;
  }

  @Route(importSpecSectionsRoute)
  @RequirePermission('drawing:manage_register', registerResource)
  @HttpCode(200)
  async import(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(importSpecSectionsRequestSchema)) body: ImportSpecSectionsRequest,
  ): Promise<SpecSectionImport> {
    const caller = maintainerOf(request, projectId);
    return this.scoped(caller, projectId, (tx) =>
      this.sections.import(tx, caller, projectId, body.csv),
    );
  }

  private scoped<T>(
    caller: SubmittalCaller,
    projectId: string,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const { tenantId, orgId: partyOrgId } = caller;
    return this.database.withScope({ tenantId, projectId, partyOrgId }, work);
  }
}
