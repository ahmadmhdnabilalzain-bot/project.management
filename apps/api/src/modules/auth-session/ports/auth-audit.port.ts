/** Injection token for the auth audit sink. */
export const AUTH_AUDIT_SINK = 'AUTH_SESSION_AUDIT_SINK';

/** Events of ADR-0011 D11 that slice 1 emits. */
export const AUTH_EVENTS = [
  'auth.login.started',
  'auth.login.success',
  'auth.login.failure',
  'auth.logout',
  'auth.session.expired',
  'auth.csrf.rejected',
  'auth.sessions.listed',
  'auth.rate_limited',
  'auth.session.revoked',
] as const;
export type AuthEventName = (typeof AUTH_EVENTS)[number];

/** Events an unauthenticated caller can trigger: capped per address so they cannot flood the log (D11). */
export const UNAUTHENTICATED_EVENTS: ReadonlySet<AuthEventName> = new Set([
  'auth.login.started',
  'auth.login.failure',
  'auth.csrf.rejected',
  'auth.rate_limited',
]);

export interface AuthAuditEvent {
  readonly name: AuthEventName;
  /** First 8 hex characters of the session hash (never the id), when one exists. */
  readonly sidHash?: string;
  readonly iss?: string;
  readonly sub?: string;
  readonly identityId?: string;
  /** Keyed hash of the client address (PDPL: no raw addresses). */
  readonly ipHash: string;
  readonly tenantId?: string;
  readonly requestId?: string | undefined;
  /** Per-event fields such as `code`, `acr`, `reason`, `idp`. Never tokens, cookies, codes or state. */
  readonly detail?: Readonly<Record<string, string | number | boolean>>;
  /** How many identical events a cap suppressed since the last one written. */
  readonly repeatCount?: number;
}

/**
 * Where auth events go. The platform audit chain is per tenant with a fixed field set
 * and cannot carry events that have no tenant (a failed login) or these extra fields
 * (ADR-0011 D11 leaves this as an open question), so slice 1 writes structured log
 * records through this port. A later change can add a chain-backed adapter without
 * touching callers.
 */
export interface AuthAuditSink {
  record(event: AuthAuditEvent): void;
}
