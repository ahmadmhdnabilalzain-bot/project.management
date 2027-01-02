import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthorisedInService } from '../../../platform/authz/index.js';
import { Database } from '../../../platform/database/database.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../../platform/idempotency/index.js';
import { keyedPost } from '../tendering.commands.js';
import { idParamSchema } from '../tendering.contract.js';
import { tenderRequest } from '../tendering.controller.js';
import {
  type InvitationListResponse,
  invitationListSchema,
  type InvitationResponse,
  invitationSchema,
  inviteRequestSchema,
  type InviteRequest,
  inviteRoute,
  listInvitationsRoute,
  MAX_INVITATIONS,
  withdrawInvitationRoute,
} from './invitation.contract.js';
import type { Invitation } from './invitation.model.js';
import { InvitationService } from './invitation.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

const response = (invitation: Invitation): InvitationResponse =>
  invitationSchema.parse({ ...invitation, invitedAt: invitation.invitedAt.toISOString() });

/** HTTP transport of a tender's invitations. */
@Controller()
export class InvitationController {
  constructor(
    @Inject(InvitationService) private readonly service: InvitationService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listInvitationsRoute)
  @AuthorisedInService()
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('tenderId', idPipe) tenderId: string,
  ): Promise<InvitationListResponse> {
    const { caller, scope } = tenderRequest(request, projectId);
    const rows = await this.database.withScope(scope, (tx) =>
      this.service.list(tx, caller, tenderId),
    );
    return invitationListSchema.parse({
      data: rows.map(response),
      page: { limit: MAX_INVITATIONS, nextCursor: null },
    });
  }

  @Route(inviteRoute)
  @AuthorisedInService()
  async invite(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('tenderId', idPipe) tenderId: string,
    @Body(new ZodValidationPipe(inviteRequestSchema)) body: InviteRequest,
  ): Promise<InvitationResponse> {
    const { caller, scope } = tenderRequest(request, projectId);
    const result = await keyedPost(
      this.idempotency,
      { caller, scope, headers: request.headers },
      { routeTemplate: inviteRoute.path, pathParams: { projectId, tenderId }, body, status: 201 },
      async (tx) => ({
        body: response(await this.service.invite(tx, caller, tenderId, body.bidderOrgId)),
      }),
      (tx) => this.service.assertMayInvite(tx, caller, tenderId),
    );
    reply.status(result.status);
    void reply.headers(result.headers);
    return result.body;
  }

  @Route(withdrawInvitationRoute)
  @AuthorisedInService()
  async remove(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('tenderId', idPipe) tenderId: string,
    @Param('invitationId', idPipe) invitationId: string,
  ): Promise<{ invitationId: string }> {
    const { caller, scope } = tenderRequest(request, projectId);
    await this.database.withScope(scope, (tx) =>
      this.service.remove(tx, caller, tenderId, invitationId),
    );
    return { invitationId };
  }
}
