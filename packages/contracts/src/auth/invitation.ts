import { z } from 'zod';
import { problem, route } from './route-helpers.js';

/** Accepting an invitation before anyone is signed in (design auth-session-slice-2 section 4). */

/** A token as it arrives: its shape is judged by the service, so every refusal reads the same. */
const INVITATION_TOKEN_MAX_LENGTH = 200;
export const invitationBodySchema = z.strictObject({
  token: z.string().max(INVITATION_TOKEN_MAX_LENGTH),
});
export const invitationPreviewSchema = z.object({
  tenantName: z.string(),
  organisationName: z.string(),
});
export type InvitationPreviewResponse = z.infer<typeof invitationPreviewSchema>;
export const invitationStartSchema = z.object({ authorizationUrl: z.url() });
export type InvitationStartResponse = z.infer<typeof invitationStartSchema>;

const invitationProblems = {
  400: problem('The body is not the token alone.'),
  403: problem('CSRF checks failed.'),
  422: problem('The invitation is invalid, expired or already used.'),
  429: problem('Too many requests.'),
  503: problem('The service is unavailable.'),
};

export const previewInvitationRoute = route({
  operationId: 'previewInvitation',
  method: 'post',
  path: '/auth/invitations/preview',
  summary: 'Who an invitation is from, before signing in',
  tags: ['auth'],
  request: { body: invitationBodySchema },
  responses: {
    200: { description: 'The invitation can be accepted.', schema: invitationPreviewSchema },
    ...invitationProblems,
  },
});

export const startInvitationRoute = route({
  operationId: 'startInvitationSignIn',
  method: 'post',
  path: '/auth/invitations/start',
  summary: 'Start the sign-in that accepts an invitation',
  tags: ['auth'],
  request: { body: invitationBodySchema },
  responses: {
    200: { description: 'Where to send the browser.', schema: invitationStartSchema },
    ...invitationProblems,
  },
});
