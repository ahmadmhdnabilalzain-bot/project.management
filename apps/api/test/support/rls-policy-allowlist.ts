import type { RlsPolicyAllowlist } from './rls-fitness.js';

/**
 * Policies that are deliberately not tenant-scoped, each bound to the exact roles and
 * command it was reviewed for (a different role or command is checked normally).
 * Adding an entry is a security decision.
 */
export const RLS_POLICY_ALLOWLIST: RlsPolicyAllowlist = {
  'public.outbox_event.relay_select': {
    roles: ['pm_relay'],
    command: 'SELECT',
    reason:
      'ADR-0013 D2: the relay role pm_relay reads every tenant outbox row to publish it; it holds no privilege on any other table.',
  },
  'public.outbox_event.relay_update': {
    roles: ['pm_relay'],
    command: 'UPDATE',
    reason:
      'ADR-0013 D2: the relay role pm_relay leases and marks rows; its UPDATE grant covers the five lease and publication columns only.',
  },
  'public.identity.identity_lookup': {
    roles: ['pm_identity'],
    command: 'SELECT',
    reason:
      'ADR-0011 D7 and ADR-0005 Amendment 1: an identity is global (one person, many tenants), so the table has no tenant column. Only the NOLOGIN definer role pm_identity, which owns the function identity_for_subject, is granted any access; pm_app has none.',
  },
};
