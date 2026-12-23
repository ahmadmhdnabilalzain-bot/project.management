import { Module } from '@nestjs/common';
import { Database } from '../../platform/database/database.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { LocationList } from './location-list.js';
import { ProjectStructureService } from './project-structure.service.js';

/**
 * Project WBS and location trees. The service is exported for the record modules that reference
 * nodes, and the list of locations
 * for the modules that serve it.
 */
@Module({
  imports: [IdempotencyModule],
  providers: [
    ProjectStructureService,
    {
      provide: LocationList,
      inject: [Database, CursorSigner],
      useFactory: (database: Database, cursors: CursorSigner) =>
        new LocationList(database, cursors),
    },
  ],
  exports: [ProjectStructureService, LocationList],
})
export class ProjectStructureModule {}
