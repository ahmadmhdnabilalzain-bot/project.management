import type { RlsPolicyAllowlist } from './rls-fitness.js';

/**
 * Policies that are deliberately not tenant-scoped: "schema.table.policy" -> why a
 * reviewer accepted it. Each is role-targeted (never `public`) and serves a
 * dedicated cross-tenant role. Adding an entry is a security decision.
 */
export const RLS_POLICY_ALLOWLIST: RlsPolicyAllowlist = {
  'public.outbox_event.relay_select':
    'ADR-0013 D2: the relay role pm_relay reads every tenant outbox row to publish it; it holds no privilege on any other table.',
  'public.outbox_event.relay_update':
    'ADR-0013 D2: the relay role pm_relay leases and marks rows; its UPDATE grant covers the five lease and publication columns only.',
};
