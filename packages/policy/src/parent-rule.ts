import type { Permission } from './generated/catalogue.js';

/**
 * Spec 01 3.3.1: `attachment:add` and `signature:create` are in every role's
 * baseline but "apply only to records on which the role has another action
 * that writes or decides". `decide` judges one permission on one resource and
 * cannot see the parent record, so the MODULE must also check the parent:
 * when this returns true, call `decide` for a write or decision permission on
 * the parent record (for example `rfi:edit` or `rfi:approve`) and refuse if
 * that is denied. A6 (open step, assignment) still applies on the parent.
 */
const PARENT_RULE_PERMISSIONS: ReadonlySet<Permission> = new Set<Permission>([
  'attachment:add',
  'signature:create',
]);

export function requiresParentWriteAction(permission: Permission): boolean {
  return PARENT_RULE_PERMISSIONS.has(permission);
}
