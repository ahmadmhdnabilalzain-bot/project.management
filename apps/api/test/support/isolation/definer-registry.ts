import type { DefinerEntry } from './types.js';

/**
 * Every SECURITY DEFINER function of the schema (RULINGS §3, ADR-0005 Amendment 1). The isolation
 * fitness check fails on a function that is not listed here and on a row with no function.
 * The migration that adds, changes or drops a definer changes this list in the same PR.
 */
export const DEFINER_REGISTRY: readonly DefinerEntry[] = [
  {
    signature: 'public.register_identity_tenant(uuid)',
    owner: 'pm_migrator',
    callers: ['pm_app'],
    reason:
      "ADR-0005 Amendment 1: indexes a login for the transaction's tenant, and only when a live user of that tenant holds it.",
  },
  {
    signature: 'public.unregister_identity_tenant(uuid)',
    owner: 'pm_migrator',
    callers: ['pm_app'],
    reason:
      "ADR-0005 Amendment 1: removes the transaction tenant's index entry when no live user of it holds the login.",
  },
  {
    signature: 'public.tenants_for_identity(uuid)',
    owner: 'pm_migrator',
    callers: ['pm_app'],
    reason:
      'ADR-0005 Amendment 1: sign-in must find the tenants of an identity before any tenant is known; returns tenant ids only.',
  },
  {
    signature:
      'public.workflow_work_item_open(text, uuid, uuid, text, text, uuid, uuid, uuid, uuid, timestamp with time zone)',
    owner: 'pm_workflow_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "ADR-0014 D7: opens a work item for another organisation, within the transaction's tenant and project only.",
  },
  {
    signature: 'public.workflow_work_item_close(uuid, text)',
    owner: 'pm_workflow_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "ADR-0014 D7: closes the work items of a step, within the transaction's tenant and project only.",
  },
  {
    signature: 'pm_grants.grant_record_access(text, uuid, uuid, text)',
    owner: 'pm_grant_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      'ADR-0005 Amendment 2 section 4: writes a record grant after checking scope, record, caller authority and that the grantee participates with a login.',
  },
  {
    signature: 'pm_grants.revoke_record_access(text, uuid, uuid)',
    owner: 'pm_grant_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      'ADR-0005 Amendment 2 section 4: removes a record grant after checking scope and caller authority, and keeps at least one originator.',
  },
];
