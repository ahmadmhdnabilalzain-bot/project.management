import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { PolicyGuard } from './policy.guard.js';

/**
 * Registers `PolicyGuard` as the global guard: every route is refused unless it is
 * `@Public()` or carries `@RequirePermission`. Import it once, in `AppModule`.
 */
@Module({
  providers: [PolicyGuard, { provide: APP_GUARD, useExisting: PolicyGuard }],
  exports: [PolicyGuard],
})
export class AuthzModule {}
