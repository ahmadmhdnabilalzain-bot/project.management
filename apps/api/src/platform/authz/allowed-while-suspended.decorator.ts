import { SetMetadata } from '@nestjs/common';

export const ALLOWED_WHILE_SUSPENDED_KEY = 'authz:allowed-while-suspended';

/**
 * A write a suspended company may still make, because it only takes access away: a suspended
 * company could otherwise not stop its own people from reading. Never for a write that gives or
 * changes anything. The policy decides the caller's right as for any other route.
 * Read on company routes only, and at method level only.
 */
export const AllowedWhileSuspended = (): MethodDecorator =>
  SetMetadata(ALLOWED_WHILE_SUSPENDED_KEY, true);
