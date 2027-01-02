import {
  type AuthorityCharge,
  type AuthorityChargeInput,
  authorityChargeInputSchema,
  type AuthorityChargeKind,
  authorityChargeKindSchema,
  type AuthorityChargeList,
  listAuthorityChargesRoute,
  recordAuthorityChargeRoute,
} from '@pm/contracts';
import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/row-version.js';
import { Database } from '../../../platform/database/database.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { registerRoute } from '../register/authority.access.js';
import { AuthorityChargeService } from './charge.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const kindPipe = new ZodValidationPipe(authorityChargeKindSchema);

@Controller()
export class AuthorityChargeController {
  constructor(
    @Inject(AuthorityChargeService) private readonly charges: AuthorityChargeService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listAuthorityChargesRoute)
  @RequirePermission('noc:view_fee', registerRoute)
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
  ): Promise<AuthorityChargeList> {
    const { caller, scope } = this.callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.charges.list(tx, caller, inspectionId));
  }

  @Route(recordAuthorityChargeRoute)
  @RequirePermission('noc:view_fee', registerRoute)
  @HttpCode(200)
  async record(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Param('chargeKind', kindPipe) kind: AuthorityChargeKind,
    @Body(new ZodValidationPipe(authorityChargeInputSchema)) body: AuthorityChargeInput,
  ): Promise<AuthorityCharge> {
    const { caller, scope } = this.callerOf(request, projectId);
    const header = request.headers['if-match'];
    const write = {
      input: body,
      ...(header === undefined ? {} : { expectedRowVersion: parseIfMatch(header) }),
    };
    const charge = await this.database.withScope(scope, (tx) =>
      this.charges.record(tx, caller, { inspectionId, kind }, write),
    );
    reply.header('etag', formatRowVersionEtag(charge.rowVersion));
    return charge;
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
