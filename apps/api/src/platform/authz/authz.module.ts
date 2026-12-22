import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Database } from '../database/database.js';
import { ACTIVE_MEMBERSHIP, DatabaseActiveMembership } from './active-membership.js';
import { PolicyGuard } from './policy.guard.js';

/**
 * Registers `PolicyGuard` as the global guard: every route is refused unless it is
 * `@Public()` or carries `@RequirePermission`
 * or `@RequireOwnData`. Import it once, in `AppModule`.
 */
@Module({
  providers: [
    PolicyGuard,
    { provide: APP_GUARD, useExisting: PolicyGuard },
    {
      provide: ACTIVE_MEMBERSHIP,
      inject: [Database],
      useFactory: (database: Database) => new DatabaseActiveMembership(database),
    },
  ],
  exports: [PolicyGuard],
})
export class AuthzModule {}
