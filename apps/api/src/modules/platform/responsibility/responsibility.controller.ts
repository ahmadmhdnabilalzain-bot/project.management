import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { RequirePermission, getRequestPrincipal } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import {
  type ResponsibilityCommandRequest,
  type ResponsibilityCommandResult,
  ResponsibilityCommands,
  toRowResponse,
} from './responsibility.commands.js';
import {
  type ChangeResponsibilityRequest,
  changeResponsibilityRequestSchema,
  changeResponsibilityRoute,
  type CreateResponsibilityRequest,
  createResponsibilityRequestSchema,
  createResponsibilityRoute,
  getResponsibilityDirectoryRoute,
  type ResponsibilityDirectory,
  type ResponsibilityDirectoryQuery,
  responsibilityDirectoryQuerySchema,
  responsibilityIdSchema,
  type ListResponsibilityQuery,
  listResponsibilityQuerySchema,
  listResponsibilityRoute,
  type ResolutionResponse,
  type ResolveResponsibilityQuery,
  resolveResponsibilityQuerySchema,
  resolveResponsibilityRoute,
  type ResponsibilityListResponse,
  type ResponsibilityRowResponse,
  type RetireResponsibilityRequest,
  retireResponsibilityRequestSchema,
  retireResponsibilityRoute,
} from '@pm/contracts';
import { ResponsibilityDirectoryReader } from './responsibility.directory.js';
import { responsibilityForbidden } from './responsibility.errors.js';
import type { ResponsibilityViewer } from './responsibility.model.js';
import { responsibilityResource } from './responsibility.resource.js';
import { ResponsibilityService } from './responsibility.service.js';

const idPipe = new ZodValidationPipe(responsibilityIdSchema);

const encodeCursor = (at: { createdAt: Date; id: string }): string =>
  Buffer.from(`${at.createdAt.toISOString()}|${at.id}`).toString('base64url');

function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  const [instant = '', id = ''] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const createdAt = new Date(instant);
  if (Number.isNaN(createdAt.getTime()) || !responsibilityIdSchema.safeParse(id).success) {
    throw new RequestValidationError([{ path: 'cursor', message: 'Not a cursor of this list.' }]);
  }
  return { createdAt, id };
}

/** HTTP transport of the matrix: identify the caller, open the scope, call the service. */
@Controller()
export class ResponsibilityController {
  constructor(
    @Inject(ResponsibilityService) private readonly service: ResponsibilityService,
    @Inject(Database) private readonly database: Database,
    @Inject(ResponsibilityCommands) private readonly commands: ResponsibilityCommands,
    @Inject(ResponsibilityDirectoryReader)
    private readonly directories: ResponsibilityDirectoryReader,
  ) {}

  @Route(listResponsibilityRoute)
  @RequirePermission('responsibility:view', responsibilityResource)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listResponsibilityQuerySchema)) query: ListResponsibilityQuery,
  ): Promise<ResponsibilityListResponse> {
    const { cursor, ...filter } = query;
    const after = cursor === undefined ? undefined : decodeCursor(cursor);
    const page = await this.scoped(request, projectId, (tx, viewer) =>
      this.service.list(tx, viewer, { ...filter, after }),
    );
    return {
      data: page.items.map(toRowResponse),
      page: {
        limit: query.limit,
        nextCursor: page.next === null ? null : encodeCursor(page.next),
      },
    };
  }

  @Route(resolveResponsibilityRoute)
  @RequirePermission('responsibility:view', responsibilityResource)
  async resolve(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(resolveResponsibilityQuerySchema))
    query: ResolveResponsibilityQuery,
  ): Promise<ResolutionResponse> {
    const { outcome, rows } = await this.scoped(request, projectId, (tx, viewer) =>
      this.service.suggest(tx, viewer, query),
    );
    return { outcome, rows: rows.map(toRowResponse) };
  }

  @Route(getResponsibilityDirectoryRoute)
  @RequirePermission('responsibility:view', responsibilityResource)
  directory(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(responsibilityDirectoryQuerySchema))
    query: ResponsibilityDirectoryQuery,
  ): Promise<ResponsibilityDirectory> {
    return this.scoped(request, projectId, (tx, viewer) =>
      this.directories.read(tx, viewer, query.placeSearch),
    );
  }

  @Route(createResponsibilityRoute)
  @RequirePermission('responsibility:edit', responsibilityResource)
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createResponsibilityRequestSchema))
    body: CreateResponsibilityRequest,
  ): Promise<ResponsibilityRowResponse> {
    return this.answer(reply, await this.commands.create(this.caller(request, projectId), body));
  }

  @Route(changeResponsibilityRoute)
  @RequirePermission('responsibility:edit', responsibilityResource)
  async change(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('rowId', idPipe) rowId: string,
    @Body(new ZodValidationPipe(changeResponsibilityRequestSchema))
    body: ChangeResponsibilityRequest,
  ): Promise<ResponsibilityRowResponse> {
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const row = await this.scoped(request, projectId, (tx, viewer) =>
      this.service.change(tx, viewer, rowId, { ...body, expectedRowVersion }),
    );
    reply.header('etag', formatRowVersionEtag(row.rowVersion));
    return toRowResponse(row);
  }

  @Route(retireResponsibilityRoute)
  @RequirePermission('responsibility:edit', responsibilityResource)
  async retire(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('rowId', idPipe) rowId: string,
    @Body(new ZodValidationPipe(retireResponsibilityRequestSchema))
    body: RetireResponsibilityRequest,
  ): Promise<ResponsibilityRowResponse> {
    const caller = this.caller(request, projectId);
    return this.answer(reply, await this.commands.retire(caller, rowId, body));
  }

  private answer(
    reply: FastifyReply,
    result: ResponsibilityCommandResult,
  ): ResponsibilityRowResponse {
    reply.status(result.status);
    void reply.headers(result.headers);
    return result.body;
  }

  private caller(request: FastifyRequest, projectId: string): ResponsibilityCommandRequest {
    const principal = getRequestPrincipal(request);
    // The guard answers 401 first; this only protects a route wired without it.
    if (principal === undefined) throw responsibilityForbidden();
    const { tenantId, orgId: partyOrgId } = principal;
    return {
      viewer: { principal, projectId },
      scope: { tenantId, projectId, partyOrgId },
      headers: request.headers,
    };
  }

  private scoped<T>(
    request: FastifyRequest,
    projectId: string,
    work: (tx: TenantTransaction, viewer: ResponsibilityViewer) => Promise<T>,
  ): Promise<T> {
    const { scope, viewer } = this.caller(request, projectId);
    return this.database.withScope(scope, (tx) => work(tx, viewer));
  }
}
