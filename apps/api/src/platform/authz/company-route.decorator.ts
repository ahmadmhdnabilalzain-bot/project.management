import { SetMetadata } from '@nestjs/common';

export const COMPANY_ROUTE_KEY = 'authz:company-route';

/**
 * Declares a route that names no project and acts for the chosen company (RULINGS 15). The
 * caller then holds the company roles only, never a project seat. Every such route is also listed
 * in `COMPANY_ROUTES` (`api-routes.ts`), which a test compares. Method level only, so no class
 * can open every route. It goes with `@RequirePermission`, whose resolver gives the company as
 * `ownerOrgId`.
 */
export function CompanyRoute(): MethodDecorator {
  return SetMetadata(COMPANY_ROUTE_KEY, true);
}
