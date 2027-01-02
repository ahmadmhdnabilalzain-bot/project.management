import { Outbox } from '../../platform/events/outbox.js';
import { ProCaseAssignmentService } from './pro/pro-case-assignment.service.js';
import { ProCaseNotices } from './pro/pro-case-notices.js';
import { ProCasePapersService } from './pro/pro-case-papers.service.js';
import { ProCaseRemovalService } from './pro/pro-case-removal.service.js';
import { ProCaseScanController } from './pro/pro-case-scan.controller.js';
import { ProCaseWorkController } from './pro/pro-case-work.controller.js';
import { Module } from '@nestjs/common';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { CompanyDocumentController } from './company-document.controller.js';
import { CompanyWatchController } from './company-watch.controller.js';
import { CompanyWatchService } from './company-watch.service.js';
import { CompanyDocumentService } from './company-document.service.js';
import { CompanyDocumentScanController } from './company-document-scan.controller.js';
import { PersonDocumentScanController } from './person-document-scan.controller.js';
import { ScanCommands } from './scan-commands.js';
import { ScanDocuments } from './scan-documents.js';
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
  imports: [IdempotencyModule, AttachmentsModule],
  controllers: [
    ComplianceCatalogueController,
    RequirementController,
    ComplianceSettingsController,
    PersonRecordController,
    PersonDocumentController,
    CompanyDocumentController,
    CompanyDocumentScanController,
    PersonDocumentScanController,
    CompanyWatchController,
    ProCaseController,
    ProCaseWorkController,
    ProCaseScanController,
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
    ProCaseAssignmentService,
    ProCasePapersService,
    ProCaseRemovalService,
    ProCaseNotices,
    { provide: Outbox, useValue: new Outbox() },
    ScanCommands,
    ScanDocuments,
  ],
})
export class StaffDocumentsModule {}
