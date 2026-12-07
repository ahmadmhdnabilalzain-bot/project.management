import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'authz:public';

/**
 * Opts a route (or controller) out of authentication and authorisation. Only for
 * routes that are public by design: liveness, readiness and the OpenAPI document.
 * Every other route is refused unless it carries `@RequirePermission`.
 */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);
