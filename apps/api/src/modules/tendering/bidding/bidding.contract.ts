import { defineRoute } from '@pm/contracts';
import { z } from 'zod';
import {
  CONTRACT_FORMS,
  ENVELOPE_MODES,
  EVALUATION_METHODS,
  INVITATION_STATUSES,
} from '../../../platform/database/schema/index.js';
import { boqItemResponse, criterionResponse } from '../package/package.contract.js';
import { BASE, common, problem, tags } from '../tendering.contract.js';

const instant = z.iso.datetime();

export const bidderInvitationListSchema = z.object({
  data: z.array(
    z.object({
      invitationId: z.uuid(),
      tenderId: z.uuid(),
      projectId: z.uuid(),
      ref: z.string(),
      titleEn: z.string().nullable(),
      titleAr: z.string().nullable(),
      bidDeadline: instant,
      status: z.enum(INVITATION_STATUSES),
    }),
  ),
});
export type BidderInvitationListResponse = z.infer<typeof bidderInvitationListSchema>;

/** What an invited company reads of a tender. Every field is one the database grants a bidder. */
export const bidderTenderSchema = z.object({
  tender: z.object({
    id: z.uuid(),
    ref: z.string(),
    titleEn: z.string().nullable(),
    titleAr: z.string().nullable(),
    scopeLabel: z.string().nullable(),
    contractForm: z.enum(CONTRACT_FORMS).nullable(),
    issuedAt: instant,
    envelopeMode: z.enum(ENVELOPE_MODES),
    evaluationMethod: z.enum(EVALUATION_METHODS),
    weightTechnicalPct: z.number().int().nullable(),
    weightCommercialPct: z.number().int().nullable(),
    clarificationDeadline: instant.nullable(),
    bidDeadline: instant,
    bidValidityDays: z.number().int(),
    bidSecurityRequired: z.boolean(),
    bidSecurityPct: z.number().nullable(),
    bidSecurityValidityDays: z.number().int().nullable(),
    acknowledgementRequired: z.boolean(),
  }),
  invitation: z.object({ id: z.uuid(), status: z.enum(INVITATION_STATUSES), invitedAt: instant }),
  issues: z.array(z.object({ issueNo: z.number().int(), issuedAt: instant })),
  criteria: z.array(criterionResponse),
  boqItems: z.array(boqItemResponse),
});
export type BidderTenderResponse = z.infer<typeof bidderTenderSchema>;

export const listMyInvitationsRoute = defineRoute({
  operationId: 'listMyTenderInvitations',
  method: 'get',
  path: '/v1/me/tender-invitations',
  summary: 'The tenders the caller’s company is invited to',
  tags,
  responses: {
    200: { description: 'The soonest deadline first.', schema: bidderInvitationListSchema },
    401: common[401],
    403: problem('Choose a company first.'),
  },
});

export const getBidderTenderRoute = defineRoute({
  operationId: 'getTenderAsBidder',
  method: 'get',
  path: `${BASE}/{tenderId}/bidding`,
  summary: 'A tender as an invited company reads it',
  tags,
  responses: {
    200: { description: 'The tender and its package.', schema: bidderTenderSchema },
    ...common,
    404: problem('Not found, or a tender the caller’s company is not invited to.'),
  },
});

export const invitationAnswerSchema = z.object({
  id: z.uuid(),
  status: z.enum(['acknowledged', 'declined']),
  respondedAt: instant,
});
export type InvitationAnswerResponse = z.infer<typeof invitationAnswerSchema>;

const answerRoute = <const Id extends string>(operationId: Id, word: string, summary: string) =>
  defineRoute({
    operationId,
    method: 'post',
    path: `${BASE}/{tenderId}/invitation/${word}`,
    summary,
    tags,
    responses: {
      200: { description: 'The answer on record.', schema: invitationAnswerSchema },
      ...common,
      404: problem('Not found, or no open invitation of the caller’s company.'),
      422: problem('INVITATION_ALREADY_ANSWERED or BID_DEADLINE_PASSED.'),
    },
  });

export const acknowledgeInvitationRoute = answerRoute(
  'acknowledgeTenderInvitation',
  'acknowledge',
  'Acknowledge the invitation to a tender',
);
export const declineInvitationRoute = answerRoute(
  'declineTenderInvitation',
  'decline',
  'Decline the invitation to a tender',
);
