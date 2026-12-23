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
  // A suspended party took a copy of a record (design `auth-session-slice-2.md` section 2.1).
  'auth.suspended.read',
  'auth.organisation.chosen',
  'auth.refresh.failure',
  'auth.backchannel.accepted',
  'auth.backchannel.rejected',
  'auth.stepup.requested',
  'auth.stepup.reauthenticated',
  'auth.stepup.success',
  'auth.stepup.failure',
] as const;
export type AuthEventName = (typeof AUTH_EVENTS)[number];

/** Events an unauthenticated caller can trigger: capped per address so they cannot flood the log (D11). */
export const UNAUTHENTICATED_EVENTS: ReadonlySet<AuthEventName> = new Set([
  'auth.login.started',
  'auth.login.failure',
  'auth.csrf.rejected',
  'auth.rate_limited',
  'auth.backchannel.rejected',
]);

interface AuthAuditEventFields {
  /** First 8 hex characters of the session hash (never the id), when one exists. */
  readonly sidHash?: string;
  /** The whole session hash, for the chain: the form signature evidence carries. */
  readonly sessionHash?: string;
  /** Names this event: evidence points to it, and the chain entry can be looked up by it. */
  readonly eventId?: string;
  /** The record the event is about, for the chain entry: what a suspended company took. */
  readonly record?: { readonly type: string; readonly id: string };
  readonly iss?: string;
  readonly sub?: string;
  readonly identityId?: string;
  /** Keyed hash of the client address (PDPL: no raw addresses). */
  readonly ipHash: string;
  readonly requestId?: string | undefined;
  /** Per-event fields such as `code`, `acr`, `reason`, `idp`. Never tokens, cookies, codes or state. */
  readonly detail?: Readonly<Record<string, string | number | boolean>>;
  /** How many identical events a cap suppressed since the last one written. */
  readonly repeatCount?: number;
}

/** Events that are also written to the tenant's audit chain. */
export type TenantChainEventName =
  | 'auth.login.success'
  | 'auth.logout'
  | 'auth.session.revoked'
  | 'auth.suspended.read'
  | 'auth.organisation.chosen'
  | 'auth.stepup.reauthenticated'
  | 'auth.stepup.success'
  | 'auth.stepup.failure';

/**
 * An event of the tenant chain must say which tenant and which user (the chain entry's actor),
 * so a new call site cannot forget them. `null` states that there is none: no tenant has been
 * chosen yet, or a logout found no session.
 */
export type AuthAuditEvent = AuthAuditEventFields &
  (
    | {
        readonly name: TenantChainEventName;
        readonly tenantId: string | null;
        readonly userId: string | null;
      }
    | {
        readonly name: Exclude<AuthEventName, TenantChainEventName>;
        readonly tenantId?: string;
        readonly userId?: string;
      }
  );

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

/**
 * Events that, once a tenant is known, are also appended to that tenant's hash-chained audit log
 * (leader ruling on ADR-0011 D11). The rest have no tenant or are not tenant records.
 */
export const TENANT_CHAIN_EVENTS: ReadonlySet<AuthEventName> = new Set<TenantChainEventName>([
  'auth.login.success',
  'auth.logout',
  'auth.session.revoked',
  'auth.organisation.chosen',
  'auth.stepup.reauthenticated',
  'auth.stepup.success',
  'auth.stepup.failure',
]);

/** Appends an auth event to a tenant's audit chain (its own transaction, the tenant's context). */
export interface TenantAuditChain {
  record(tenantId: string, event: AuthAuditEvent): Promise<void>;
}
