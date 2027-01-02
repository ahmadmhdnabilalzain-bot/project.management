import { defineRoute } from '@pm/contracts';
import { z } from 'zod';
import { INVITATION_STATUSES } from '../../../platform/database/schema/index.js';
import { BASE, common, problem, tags } from '../tendering.contract.js';

export const MAX_INVITATIONS = 100;

export const inviteRequestSchema = z.strictObject({ bidderOrgId: z.uuid() });
export type InviteRequest = z.infer<typeof inviteRequestSchema>;

export const invitationSchema = z.object({
  id: z.uuid(),
  bidderOrgId: z.uuid(),
  nameEn: z.string(),
  nameAr: z.string().nullable(),
  status: z.enum(INVITATION_STATUSES),
  invitedAt: z.iso.datetime(),
});
export type InvitationResponse = z.infer<typeof invitationSchema>;

export const invitationListSchema = z.object({
  data: z.array(invitationSchema),
  page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type InvitationListResponse = z.infer<typeof invitationListSchema>;

const PATH = `${BASE}/{tenderId}/invitations`;
const draftOnly = problem('STAGE_GATE_CLOSED or REFERENCE_INVALID.');

export const listInvitationsRoute = defineRoute({
  operationId: 'listTenderInvitations',
  method: 'get',
  path: PATH,
  summary: 'The companies a tender is sent to',
  tags,
  responses: { 200: { description: 'All of them.', schema: invitationListSchema }, ...common },
});

export const inviteRoute = defineRoute({
  operationId: 'inviteToTender',
  method: 'post',
  path: PATH,
  summary: 'Invite a company to a draft tender',
  tags,
  idempotency: 'required',
  responses: {
    201: { description: 'The invitation.', schema: invitationSchema },
    400: problem('IDEMPOTENCY_KEY_REQUIRED or IDEMPOTENCY_KEY_INVALID.'),
    409: problem('IDEMPOTENCY_IN_PROGRESS.'),
    422: draftOnly,
    ...common,
  },
});

export const withdrawInvitationRoute = defineRoute({
  operationId: 'removeTenderInvitation',
  method: 'delete',
  path: `${PATH}/{invitationId}`,
  summary: 'Take an invitation out of a draft tender',
  tags,
  responses: {
    200: { description: 'Removed.', schema: z.object({ invitationId: z.uuid() }) },
    422: draftOnly,
    ...common,
  },
});
