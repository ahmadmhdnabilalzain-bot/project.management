import { Controller, HttpCode, HttpStatus, Inject, Param, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { BidderRoute, type PrincipalRequest } from '../../../platform/authz/index.js';
import { Database } from '../../../platform/database/database.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { tenderNotFound } from '../tendering.errors.js';
import { idParamSchema } from '../tendering.contract.js';
import {
  type BidderInvitationListResponse,
  bidderInvitationListSchema,
  type BidderTenderResponse,
  bidderTenderSchema,
  getBidderTenderRoute,
  listMyInvitationsRoute,
  acknowledgeInvitationRoute,
  declineInvitationRoute,
  invitationAnswerSchema,
  type InvitationAnswerResponse,
} from './bidding.contract.js';
import { BiddingRepository } from './bidding.repository.js';
import { InvitationAnswerService } from './invitation-answer.service.js';
import type { BidderScope } from '../../../platform/database/scope-transaction.js';

const iso = (value: Date | string | null): string | null =>
  value === null ? null : new Date(value).toISOString();

/** The person and the company they act for, as the session says; never from the request. */
function company(request: FastifyRequest): { tenantId: string; partyOrgId: string } {
  const { principal } = request as unknown as PrincipalRequest;
  // The guard lets a bidder route through only with both.
  if (principal === undefined) throw tenderNotFound();
  return { tenantId: principal.tenantId, partyOrgId: principal.orgId };
}

/** HTTP transport of what an invited company reads (design `tender.md` 7.2). */
@Controller()
export class BiddingController {
  constructor(
    @Inject(BiddingRepository) private readonly repository: BiddingRepository,
    @Inject(Database) private readonly database: Database,
    @Inject(InvitationAnswerService) private readonly answers: InvitationAnswerService,
  ) {}

  @Route(acknowledgeInvitationRoute)
  @BidderRoute('tender_invitation:edit')
  @HttpCode(HttpStatus.OK)
  acknowledge(
    @Req() request: FastifyRequest,
    @Param('projectId', new ZodValidationPipe(idParamSchema)) projectId: string,
    @Param('tenderId', new ZodValidationPipe(idParamSchema)) tenderId: string,
  ): Promise<InvitationAnswerResponse> {
    return this.answer({ ...company(request), projectId, tenderId }, request, 'acknowledged');
  }

  @Route(declineInvitationRoute)
  @BidderRoute('tender_invitation:edit')
  @HttpCode(HttpStatus.OK)
  decline(
    @Req() request: FastifyRequest,
    @Param('projectId', new ZodValidationPipe(idParamSchema)) projectId: string,
    @Param('tenderId', new ZodValidationPipe(idParamSchema)) tenderId: string,
  ): Promise<InvitationAnswerResponse> {
    return this.answer({ ...company(request), projectId, tenderId }, request, 'declined');
  }

  private async answer(
    scope: BidderScope,
    request: FastifyRequest,
    word: 'acknowledged' | 'declined',
  ): Promise<InvitationAnswerResponse> {
    const { principal } = request as unknown as PrincipalRequest;
    if (principal === undefined) throw tenderNotFound();
    const answer = await this.answers.answer(scope, principal.userId, word);
    return invitationAnswerSchema.parse({ ...answer, respondedAt: iso(answer.respondedAt) });
  }

  @Route(listMyInvitationsRoute)
  @BidderRoute()
  async mine(@Req() request: FastifyRequest): Promise<BidderInvitationListResponse> {
    const rows = await this.database.withScope(company(request), (tx) =>
      this.repository.invitations(tx),
    );
    return bidderInvitationListSchema.parse({
      data: rows.map((row) => ({ ...row, bidDeadline: iso(row.bidDeadline) })),
    });
  }

  @Route(getBidderTenderRoute)
  @BidderRoute()
  async tender(
    @Req() request: FastifyRequest,
    @Param('projectId', new ZodValidationPipe(idParamSchema)) projectId: string,
    @Param('tenderId', new ZodValidationPipe(idParamSchema)) tenderId: string,
  ): Promise<BidderTenderResponse> {
    const found = await this.database.withBidderScope(
      { ...company(request), projectId, tenderId },
      (tx) => this.repository.tender(tx, tenderId),
    );
    if (found === null) throw tenderNotFound();
    const { tender, invitation, issues, criteria, boqItems } = found;
    return bidderTenderSchema.parse({
      tender: {
        ...tender,
        issuedAt: iso(tender.issuedAt),
        clarificationDeadline: iso(tender.clarificationDeadline),
        bidDeadline: iso(tender.bidDeadline),
      },
      invitation: { ...invitation, invitedAt: iso(invitation.invitedAt) },
      issues: issues.map((issue) => ({ ...issue, issuedAt: iso(issue.issuedAt) })),
      criteria,
      boqItems,
    });
  }
}
