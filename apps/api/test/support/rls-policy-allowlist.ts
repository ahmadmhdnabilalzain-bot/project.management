import type { RlsPolicyAllowlist } from './rls-fitness.js';

/**
 * Policies that are deliberately not tenant-scoped, each bound to the exact roles and
 * command it was reviewed for (a different role or command is checked normally).
 * Adding an entry is a security decision.
 */
export const RLS_POLICY_ALLOWLIST: RlsPolicyAllowlist = {
  'public.record_party_grant.grant_definer_select': {
    roles: ['pm_grant_definer'],
    command: 'SELECT',
    reason:
      'Leader ruling section 3: the NOLOGIN definer role pm_grant_definer reads the grant store inside grant_record_access and revoke_record_access; the policy is tenant and project only and the role has no other table access.',
  },
  'public.record_party_grant.grant_definer_insert': {
    roles: ['pm_grant_definer'],
    command: 'INSERT',
    reason:
      'Leader ruling section 3: grant_record_access writes grants as pm_grant_definer; WITH CHECK is tenant and project only, so the function cannot write into another tenant or project.',
  },
  'public.record_party_grant.grant_definer_delete': {
    roles: ['pm_grant_definer'],
    command: 'DELETE',
    reason:
      'Leader ruling section 3: revoke_record_access removes grants as pm_grant_definer; USING is tenant and project only.',
  },
  'public.participants.grant_definer_select': {
    roles: ['pm_grant_definer'],
    command: 'SELECT',
    reason:
      'Leader ruling section 3: grant_record_access checks that the grantee is a participant of the project. SELECT on five columns, tenant and project only.',
  },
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
};
