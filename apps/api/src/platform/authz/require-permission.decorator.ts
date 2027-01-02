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

export const ALSO_REQUIRE_KEY = 'authz:also-require-permission';

/**
 * For a route that needs two permissions: `permission` is asked on the resource `RequirePermission`
 * resolved, after its own, by the same guard. So both are decided, logged and checked against the
 * stage before anything of the route runs, a replay of a stored answer included.
 */
export function AlsoRequirePermission(permission: Permission): MethodDecorator {
  return SetMetadata(ALSO_REQUIRE_KEY, permission);
}

export const TAKES_A_COPY_KEY = 'authz:takes-a-copy';

/**
 * Marks a route that hands out a file or a link under a permission whose name does not say so. A
 * suspended party's copy is then audited, as for `:download` and `:export`.
 */
export function TakesACopy(): MethodDecorator {
  return SetMetadata(TAKES_A_COPY_KEY, true);
}
