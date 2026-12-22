import type { InvitationRefusalReason } from '../telemetry/metrics/label-sets.js';
import type { VerifiedSignIn } from './verified-sign-in.js';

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
  /** Links the signed-in person, or throws an {@link InvitationRefusal}. */
  acceptInvitation(signIn: VerifiedSignIn, invitation: InvitationRef): Promise<unknown>;
}

/** Every refusal answers the same; the reason is for the audit trail, a metric and the log. */
export interface InvitationRefusal extends Error {
  readonly refusalReason: InvitationRefusalReason;
}

export function isInvitationRefusal(error: unknown): error is InvitationRefusal {
  return error instanceof Error && 'refusalReason' in error;
}
