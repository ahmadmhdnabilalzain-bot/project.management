import { Module } from '@nestjs/common';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { ProjectStructureService } from './project-structure.service.js';

/**
 * Project WBS and location trees. No controller yet: auth and the policy
 * service are built in parallel slices, so the service is exported for them
 * and for the record modules that reference nodes.
 */
@Module({
  imports: [IdempotencyModule],
  providers: [ProjectStructureService],
  exports: [ProjectStructureService],
})
export class ProjectStructureModule {}
