import { SetMetadata } from '@nestjs/common';
import type { ReferencePermission } from '@pm/policy';

export const REFERENCE_KEY = 'authz:require-reference';

/**
 * For a route that only reads one of the tenant's shared reference lists. There is no resource to
 * load: the list belongs to no project or company, and `decideReference` names who reads it.
 * Method level only, so no class can open every route; the guard refuses it on a write.
 */
export function RequireReference(permission: ReferencePermission): MethodDecorator {
  return SetMetadata(REFERENCE_KEY, permission);
}
