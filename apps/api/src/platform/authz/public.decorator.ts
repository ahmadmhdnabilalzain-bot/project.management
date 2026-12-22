import { IS_PUBLIC_KEY, markUnlessContradicted } from './public-or-step-up.js';

export { IS_PUBLIC_KEY };

/**
 * Opts one route handler out of authentication and authorisation. Only for routes
 * that are public by design: liveness, readiness and the OpenAPI document.
 * Method-only on purpose: a class-level `@Public()` would silently expose every
 * handler added to the controller later. Every other route is refused unless it
 * carries `@RequirePermission`.
 */
export const Public = (): MethodDecorator => markUnlessContradicted(IS_PUBLIC_KEY, true);
