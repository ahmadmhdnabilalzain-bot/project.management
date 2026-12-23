import type { VerifiedSignIn } from './verified-sign-in.js';

/** Why an invitation was refused. The person is told none of these. */
export const INVITATION_REFUSALS = [
  'malformed_token',
  'no_verified_address',
  'authentication_not_new',
  'no_live_invitation',
  'used',
  'revoked',
  'expired',
  'data_key_unavailable',
  'address_mismatch',
  'user_unavailable',
  'organisation_without_login',
  'used_meanwhile',
  'identity_already_a_user',
  'no_answer',
] as const;
export type InvitationRefusalReason = (typeof INVITATION_REFUSALS)[number];

/**
 * What the sign-in flow asks of whoever owns invitations (the tenancy module). It lives here so
 * that neither module imports the other's internals.
 */

/** An invitation as the login transaction carries it: enough to redeem it, not the token. */
export interface InvitationRef {
  readonly tenantId: string;
  /** SHA-256 of the token's secret part. */
  readonly tokenHash: string;
}

/** Who invites, shown before the person signs in. */
export interface InvitationPreview {
  readonly tenantName: string;
  readonly organisationName: string;
}

export interface InvitationAcceptance {
  /** Throws an {@link InvitationRefusal} for a token that is not shaped like one. */
  invitationRef(token: string): InvitationRef;
  /** Throws an {@link InvitationRefusal} unless the invitation can still be accepted. */
  previewInvitation(token: string): Promise<InvitationPreview>;
  /** Records a refusal the sign-in flow decided on and returns the error that says it. */
  refuseSignIn(
    invitation: InvitationRef,
    reason: InvitationRefusalReason,
  ): Promise<InvitationRefusal>;
  /** Links the signed-in person, or throws an {@link InvitationRefusal}. */
  acceptInvitation(signIn: VerifiedSignIn, invitation: InvitationRef): Promise<unknown>;
}

/** Every refusal answers the same; the reason is for the audit trail and the log. */
export interface InvitationRefusal extends Error {
  readonly refusalReason: InvitationRefusalReason;
}

export function isInvitationRefusal(error: unknown): error is InvitationRefusal {
  return error instanceof Error && 'refusalReason' in error;
}
