import { SetMetadata } from '@nestjs/common';
import type { Permission, ResourceContext } from '@pm/policy';
import type { PrincipalRequest } from './request-principal.js';

export const REQUIRE_PERMISSION_KEY = 'authz:require-permission';

/**
 * Loads the attributes of the record the request targets (tenant, project,
 * owner organisation, ...). Return `undefined` when the record does not exist:
 * the guard answers 404. It must return attributes only, never field values.
 */
export type ResourceResolver = (
  request: PrincipalRequest,
) => ResourceContext | undefined | Promise<ResourceContext | undefined>;

export interface PermissionRequirement {
  readonly permission: Permission;
  readonly resolve: ResourceResolver;
}

/** Requires `permission` on the resource the resolver returns. The global `PolicyGuard` (registered by `AuthzModule`) enforces it. */
export function RequirePermission(
  permission: Permission,
  resolve: ResourceResolver,
): MethodDecorator & ClassDecorator {
  const requirement: PermissionRequirement = { permission, resolve };
  return SetMetadata(REQUIRE_PERMISSION_KEY, requirement);
}
