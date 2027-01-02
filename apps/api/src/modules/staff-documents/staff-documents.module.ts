import { Module } from '@nestjs/common';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { CompanyDocumentController } from './company-document.controller.js';
import { CompanyWatchController } from './company-watch.controller.js';
import { CompanyWatchService } from './company-watch.service.js';
import { CompanyDocumentService } from './company-document.service.js';
import { PersonDocumentController } from './person-document.controller.js';
import { PersonDocumentRevealService } from './person-document-reveal.js';
import { PersonDocumentService } from './person-document.service.js';
import { PersonRecordController } from './person-record.controller.js';
import { PersonOffboardingService } from './person-offboarding.js';
import { PersonRecordService } from './person-record.service.js';
import { ComplianceCatalogueController } from './compliance-catalogue.controller.js';
import { ComplianceSettingsController } from './compliance-settings.controller.js';
import { ComplianceSettingsService } from './compliance-settings.service.js';
import { DocumentTypeService } from './document-type.service.js';
import { RequirementController } from './requirement.controller.js';
import { RequirementService } from './requirement.service.js';
import { ProCaseController } from './pro/pro-case.controller.js';
import { ProCaseLog } from './pro/pro-case-log.js';
import { ProCaseShareService } from './pro/pro-case-share.service.js';
import { ProCaseService } from './pro/pro-case.service.js';
import { StaffRoleService } from './staff-role.service.js';

/**
 * Staff and company documents (design `docs/design/staff-and-company-documents.md`): the reference
 * data and the matrix versions, and a company's own papers: its people, their documents and its
 * company documents. Registered in `modules/registry.ts`.
 */
@Module({
  imports: [IdempotencyModule],
  controllers: [
    ComplianceCatalogueController,
    RequirementController,
    ComplianceSettingsController,
    PersonRecordController,
    PersonDocumentController,
    CompanyDocumentController,
    CompanyWatchController,
    ProCaseController,
  ],
  providers: [
    ComplianceSettingsService,
    DocumentTypeService,
    RequirementService,
    StaffRoleService,
    PersonRecordService,
    PersonDocumentService,
    PersonDocumentRevealService,
    PersonOffboardingService,
    CompanyDocumentService,
    CompanyWatchService,
    ProCaseLog,
    ProCaseShareService,
    ProCaseService,
  ],
})
export class StaffDocumentsModule {}
