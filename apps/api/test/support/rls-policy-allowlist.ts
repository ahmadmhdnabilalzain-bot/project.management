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
  'public.attachments.sweeper_select': {
    roles: ['pm_attachment_sweeper'],
    command: 'SELECT',
    reason:
      'ADR-0007 slice 2: the abandoned-upload sweeper reads pending uploads of every tenant to clean them up; its SELECT grant covers seven bookkeeping columns, never a filename or content type, and it holds no privilege on any other table.',
  },
  'public.attachments.sweeper_update': {
    roles: ['pm_attachment_sweeper'],
    command: 'UPDATE',
    reason:
      'ADR-0007 slice 2: the sweeper may only move a pending upload to deleted (WITH CHECK status = deleted); its UPDATE grant covers status, updated_at and row_version only.',
  },
  'public.outbox_event.relay_update': {
    roles: ['pm_relay'],
    command: 'UPDATE',
    reason:
      'ADR-0013 D2: the relay role pm_relay leases and marks rows; its UPDATE grant covers the five lease and publication columns only.',
  },
};
