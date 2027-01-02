import {
  type AuthorityPenalty,
  type AuthorityPenaltyAmount,
  type AuthorityPenaltyAmountInput,
  authorityPenaltyAmountInputSchema,
  type AuthorityPenaltyCreate,
  authorityPenaltyCreateSchema,
  type AuthorityPenaltyList,
  type AuthorityPenaltyStatusChange,
  authorityPenaltyStatusChangeSchema,
  changeAuthorityPenaltyStatusRoute,
  createAuthorityPenaltyRoute,
  getAuthorityPenaltyAmountRoute,
  listAuthorityPenaltiesRoute,
  recordAuthorityPenaltyAmountRoute,
} from '@pm/contracts';
import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER, IdempotencyService } from '../../../platform/idempotency/index.js';
import { runIdempotentPost } from '../idempotent-post.js';
import { registerRoute } from '../register/authority.access.js';
import { AuthorityPenaltyReads } from './penalty.read.js';
import { AuthorityPenaltyService } from './penalty.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/**
 * Every guard lets in whoever may read visits: which company may write, and who may read an
 * amount, depends on the visit and the grant, so the services and the database say.
 */
@Controller()
export class AuthorityPenaltyController {
  constructor(
    @Inject(AuthorityPenaltyService) private readonly penalties: AuthorityPenaltyService,
    @Inject(AuthorityPenaltyReads) private readonly reads: AuthorityPenaltyReads,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listAuthorityPenaltiesRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
  ): Promise<AuthorityPenaltyList> {
    const { caller, scope } = this.callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.reads.list(tx, caller, inspectionId));
  }

  @Route(createAuthorityPenaltyRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Body(new ZodValidationPipe(authorityPenaltyCreateSchema)) body: AuthorityPenaltyCreate,
  ): Promise<AuthorityPenalty> {
    const { caller, scope } = this.callerOf(request, projectId);
    const header = request.headers[IDEMPOTENCY_KEY_HEADER];
    const answer = await runIdempotentPost(this.idempotency, {
      caller,
      scope,
      keyHeader: Array.isArray(header) ? header.join(',') : header,
      routeTemplate: createAuthorityPenaltyRoute.path,
      pathParams: { projectId, inspectionId },
      body,
      status: 201,
      // The guard has asked for the view; the host is asked again inside the command.
      authorise: () => undefined,
      work: async (tx) => {
        const id = await this.penalties.create(tx, caller, inspectionId, body);
        return this.reads.one(tx, caller, id);
      },
    });
    reply.status(answer.status).headers(answer.headers);
    return answer.body;
  }

  @Route(changeAuthorityPenaltyStatusRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  @HttpCode(200)
  async changeStatus(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('penaltyId', idPipe) penaltyId: string,
    @Body(new ZodValidationPipe(authorityPenaltyStatusChangeSchema))
    body: AuthorityPenaltyStatusChange,
  ): Promise<AuthorityPenalty> {
    const { caller, scope } = this.callerOf(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const view = await this.database.withScope(scope, async (tx) => {
      await this.penalties.changeStatus(tx, caller, { id: penaltyId, expectedRowVersion }, body);
      return this.reads.one(tx, caller, penaltyId);
    });
    reply.header('etag', formatRowVersionEtag(view.rowVersion));
    return view;
  }

  @Route(getAuthorityPenaltyAmountRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  async amount(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('penaltyId', idPipe) penaltyId: string,
  ): Promise<AuthorityPenaltyAmount> {
    const { caller, scope } = this.callerOf(request, projectId);
    const view = await this.database.withScope(scope, (tx) =>
      this.reads.amount(tx, caller, penaltyId),
    );
    reply.header('etag', formatRowVersionEtag(view.rowVersion));
    return view;
  }

  @Route(recordAuthorityPenaltyAmountRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  @HttpCode(200)
  async recordAmount(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('penaltyId', idPipe) penaltyId: string,
    @Body(new ZodValidationPipe(authorityPenaltyAmountInputSchema))
    body: AuthorityPenaltyAmountInput,
  ): Promise<AuthorityPenaltyAmount> {
    const { caller, scope } = this.callerOf(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const view = await this.database.withScope(scope, async (tx) => {
      const change = { id: penaltyId, expectedRowVersion };
      await this.penalties.recordAmount(tx, caller, change, body);
      return this.reads.amount(tx, caller, penaltyId);
    });
    reply.header('etag', formatRowVersionEtag(view.rowVersion));
    return view;
  }

  private callerOf(request: FastifyRequest, projectId: string) {
    const principal = getRequestPrincipal(request);
    const scope = getRequestScope(request);
    if (principal === undefined || scope === undefined) {
      throw new Error('A guarded route ran without a principal.');
    }
    return { caller: { principal, projectId }, scope };
  }
}
