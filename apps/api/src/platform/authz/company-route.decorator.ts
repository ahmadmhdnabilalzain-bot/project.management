import { applyDecorators, SetMetadata } from '@nestjs/common';
import type { ReferencePermission } from '@pm/policy';

export const COMPANY_ROUTE_KEY = 'authz:company-route';
export const REFUSAL_VISIBILITY_KEY = 'authz:refusal-visibility';
export const HIDDEN_REFUSALS_KEY = 'authz:hidden-refusals';

/**
 * Declares a route that names no project and acts for the chosen company (RULINGS 15). The
 * caller then holds the company roles only, never a project seat. Every such route is also listed
 * in `COMPANY_ROUTES` (`api-routes.ts`), which a test compares. Method level only, so no class
 * can open every route. It goes with `@RequirePermission`, whose resolver gives the company as
 * `ownerOrgId`.
 *
 * `visibleTo` names the reference list the route writes to. A refusal then answers 403 to whoever
 * may read that list, as `decideReference` judges it for the read, and 404 to everyone else. It
 * never turns a refusal into a permission.
 *
 * `hideRefusals` answers every refusal of the decision with 404, for a route whose very answer is
 * for administrators only.
 */
export function CompanyRoute(
  options: { visibleTo?: ReferencePermission; hideRefusals?: boolean } = {},
): MethodDecorator {
  return applyDecorators(
    SetMetadata(COMPANY_ROUTE_KEY, true),
    ...(options.visibleTo === undefined
      ? []
      : [SetMetadata(REFUSAL_VISIBILITY_KEY, options.visibleTo)]),
    ...(options.hideRefusals === true ? [SetMetadata(HIDDEN_REFUSALS_KEY, true)] : []),
  );
}
