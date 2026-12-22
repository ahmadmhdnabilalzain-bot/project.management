import { Module } from '@nestjs/common';
import { APP_GUARD, DiscoveryModule } from '@nestjs/core';
import { Database } from '../database/database.js';
import { ACTIVE_MEMBERSHIP, DatabaseActiveMembership } from './active-membership.js';
import { PolicyGuard } from './policy.guard.js';
import { RouteMarkerCheck } from './route-marker.check.js';
import { DatabaseProjectStageReader, PROJECT_STAGE_READER } from './project-stage-reader.js';

/**
 * Registers `PolicyGuard` as the global guard: every route is refused unless it is
 * `@Public()` or carries `@RequirePermission`
 * or `@RequireOwnData`. Import it once, in `AppModule`.
 */
@Module({
  imports: [DiscoveryModule],
  providers: [
    RouteMarkerCheck,
    PolicyGuard,
    { provide: APP_GUARD, useExisting: PolicyGuard },
    {
      provide: ACTIVE_MEMBERSHIP,
      inject: [Database],
      useFactory: (database: Database) => new DatabaseActiveMembership(database),
    },
    {
      provide: PROJECT_STAGE_READER,
      inject: [Database],
      useFactory: (database: Database) => new DatabaseProjectStageReader(database),
    },
  ],
  exports: [PolicyGuard],
})
export class AuthzModule {}
