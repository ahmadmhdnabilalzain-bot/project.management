/** Injection token for the validated browser-session settings (`config.auth`, never null here). */
export const AUTH_CONFIG = Symbol('AUTH_CONFIG');

/** Whoever owns invitations: the tenancy module's user service. */
export const INVITATION_ACCEPTANCE = 'AUTH_SESSION_INVITATIONS';
