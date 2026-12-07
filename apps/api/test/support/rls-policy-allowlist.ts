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
  'public.attendance_devices.attendance_resolve_select': {
    roles: ['pm_attendance_def'],
    command: 'SELECT',
    reason:
      'Design 06 / ADR-0010: the definer owner pm_attendance_def resolves a device id to its tenant before the tenant is known (attendance_resolve_device); it reads five columns and is reachable only through that function.',
  },
  'public.attendance_device_credentials.attendance_resolve_select': {
    roles: ['pm_attendance_def'],
    command: 'SELECT',
    reason:
      'Design 06 / ADR-0010: the definer owner pm_attendance_def reads the id and state of the active credential for attendance_resolve_device; it cannot read the sealed secret.',
  },
};
