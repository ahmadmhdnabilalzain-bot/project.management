import { SetMetadata } from '@nestjs/common';
import type { OwnDataPermission } from '@pm/policy';

export const OWN_DATA_KEY = 'authz:require-own-data';

/**
 * For a route that serves only the caller's own data, under `/v1/me`. There is no resource to
 * load: the handler takes the person from the principal and never from the request, which
 * `own-data-routes.test.ts` enforces. Method level only, so no class can open every route.
 */
export function RequireOwnData(permission: OwnDataPermission): MethodDecorator {
  return SetMetadata(OWN_DATA_KEY, permission);
}
