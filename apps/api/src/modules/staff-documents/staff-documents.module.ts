import { Module } from '@nestjs/common';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { ComplianceCatalogueController } from './compliance-catalogue.controller.js';
import { ComplianceSettingsController } from './compliance-settings.controller.js';
import { ComplianceSettingsService } from './compliance-settings.service.js';
import { DocumentTypeService } from './document-type.service.js';
import { RequirementController } from './requirement.controller.js';
import { RequirementService } from './requirement.service.js';
import { StaffRoleService } from './staff-role.service.js';

/**
 * Staff and company documents (design `docs/design/staff-and-company-documents.md`): the reference
 * data, its routes and the matrix versions. No person and no document lives here yet. Registered
 * in `modules/registry.ts`.
 */
@Module({
  imports: [IdempotencyModule],
  controllers: [ComplianceCatalogueController, RequirementController, ComplianceSettingsController],
  providers: [ComplianceSettingsService, DocumentTypeService, RequirementService, StaffRoleService],
})
export class StaffDocumentsModule {}
