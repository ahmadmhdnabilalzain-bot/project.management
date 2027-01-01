import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import { PROBLEM_CODES } from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  AuthorisedInService,
  getRequestPrincipal,
  getRequestScope,
} from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { TenderCommands, toTenderResponse } from './tendering.commands.js';
import {
  type ChangeTenderRequest,
  changeTenderRequestSchema,
  changeTenderRoute,
  type CreateTenderRequest,
  createTenderRequestSchema,
  createTenderRoute,
  getTenderRoute,
  idParamSchema,
  type ListTendersQuery,
  listTendersQuerySchema,
  listTendersRoute,
  type TenderListResponse,
  type TenderResponse,
} from './tendering.contract.js';
import { tenderNotFound } from './tendering.errors.js';
import type { TenderPosition } from './tendering.repository.js';
import { TenderService } from './tendering.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

const encodeCursor = ({ createdAt, id }: TenderPosition): string =>
  Buffer.from(`${createdAt.toISOString()}|${id}`).toString('base64url');

function decodeCursor(cursor: string): TenderPosition {
  const [instant = '', id = ''] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const createdAt = new Date(instant);
  if (Number.isNaN(createdAt.getTime()) || !idParamSchema.safeParse(id).success) {
    throw new RequestValidationError([{ path: 'cursor', message: 'Not a cursor of this list.' }]);
  }
  return { createdAt, id };
}

/** `404` unless the caller is a participant of the project the path names. */
export function tenderRequest(request: FastifyRequest, projectId: string) {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  const scope = getRequestScope(request);
  if (scope?.participantId === undefined || scope.projectId !== projectId) throw tenderNotFound();
  return { caller: { principal, projectId, participantId: scope.participantId }, scope };
}

/** HTTP transport of the tender headers: identify the caller, open the scope, call the service. */
@Controller()
export class TenderController {
  constructor(
    @Inject(TenderService) private readonly service: TenderService,
    @Inject(TenderCommands) private readonly commands: TenderCommands,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listTendersRoute)
  @AuthorisedInService()
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listTendersQuerySchema)) query: ListTendersQuery,
  ): Promise<TenderListResponse> {
    const { caller, scope } = tenderRequest(request, projectId);
    const after = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
    const page = await this.database.withScope(scope, (tx) =>
      this.service.list(tx, caller, { after, limit: query.limit }),
    );
    return {
      data: page.items.map(toTenderResponse),
      page: {
        limit: query.limit,
        nextCursor: page.next === null ? null : encodeCursor(page.next),
      },
    };
  }

  @Route(getTenderRoute)
  @AuthorisedInService()
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('tenderId', idPipe) tenderId: string,
  ): Promise<TenderResponse> {
    const { caller, scope } = tenderRequest(request, projectId);
    const tender = await this.database.withScope(scope, (tx) =>
      this.service.get(tx, caller, tenderId),
    );
    reply.header('etag', formatRowVersionEtag(tender.rowVersion));
    return toTenderResponse(tender);
  }

  @Route(createTenderRoute)
  @AuthorisedInService()
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createTenderRequestSchema)) body: CreateTenderRequest,
  ): Promise<TenderResponse> {
    const { caller, scope } = tenderRequest(request, projectId);
    const result = await this.commands.create({ caller, scope, headers: request.headers }, body);
    reply.status(result.status);
    void reply.headers(result.headers);
    return result.body;
  }

  @Route(changeTenderRoute)
  @AuthorisedInService()
  async change(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('tenderId', idPipe) tenderId: string,
    @Body(new ZodValidationPipe(changeTenderRequestSchema)) body: ChangeTenderRequest,
  ): Promise<TenderResponse> {
    const { caller, scope } = tenderRequest(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const tender = await this.database.withScope(scope, (tx) =>
      this.service.change(tx, caller, tenderId, { ...body, expectedRowVersion }),
    );
    reply.header('etag', formatRowVersionEtag(tender.rowVersion));
    return toTenderResponse(tender);
  }
}
