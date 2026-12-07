import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'authz:public';

/**
 * Opts one route handler out of authentication and authorisation. Only for routes
 * that are public by design: liveness, readiness and the OpenAPI document.
 * Method-only on purpose: a class-level `@Public()` would silently expose every
 * handler added to the controller later. Every other route is refused unless it
 * carries `@RequirePermission`.
 */
export const Public = (): MethodDecorator => SetMetadata(IS_PUBLIC_KEY, true);
