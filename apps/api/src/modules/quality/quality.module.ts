import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { systemClock } from '../../platform/events/clock.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { MoneyGuard, MoneyGuardModule } from '../../platform/money-guard/index.js';
import { NumberingService } from '../../platform/numbering/index.js';
import { ParticipationRepository } from '../auth-session/index.js';
import {
  WorkflowEngineService,
  WorkflowModule,
  WorkflowRegistry,
} from '../platform/workflow/index.js';
import { BuiltInChecklists, InspectionChecklists } from './inspections/checklist.port.js';
import { InspectionBookingService } from './inspections/inspection-booking.service.js';
import { InspectionCommands } from './inspections/inspection.commands.js';
import { InspectionController } from './inspections/inspection.controller.js';
import { MaterialInspectionController } from './inspections/material-inspection.controller.js';
import { InspectionReads } from './inspections/inspection.read.js';
import { inspectionRegistrations } from './inspections/inspection.registration.js';
import { InspectionRepository } from './inspections/inspection.repository.js';
import { InspectionReviewers } from './inspections/inspection.reviewers.js';
import { InspectionService } from './inspections/inspection.service.js';
import { InspectionWorkflow } from './inspections/inspection.workflow.js';
import { materialInspectionSource } from './inspections/material-inspection-source.js';
import {
  MaterialInspectionRegistry,
  MaterialInspectionsModule,
} from '../../platform/materials/material-inspections.js';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { externalRecordAttachments } from './external-records/external-record.attachments.js';
import { ExternalRecordController } from './external-records/external-record.controller.js';
import { ExternalRecordRepository } from './external-records/external-record.repository.js';
import { ExternalRecordService } from './external-records/external-record.service.js';
import { Database } from '../../platform/database/database.js';
import { PlatformQualityNumbering, QualityNumbering } from './quality.numbering.js';
import { SearchSourceRegistry, SearchSourcesModule } from '../../platform/search/index.js';
import {
  ApprovedMaterialRegistry,
  ApprovedMaterialsModule,
} from '../../platform/materials/approved-materials.js';
import { approvedMaterialSource } from './inspections/approved-material-source.js';
import { inspectionSearchSource } from './inspections/inspection.search.js';

/**
 * Quality: inspections (WIR and MIR), NCRs and snags (spec 04, design `docs/design/04-quality.md`).
 * Work inspection requests with booking and result (`inspections/`) and non-conformance reports
 * (`ncr/`, its own module) are built. References come from the platform `NumberingService` through the `QualityNumbering`
 * port. Registered in `modules/registry.ts`.
 */
@Module({
  imports: [
    ApprovedMaterialsModule,
    MaterialInspectionsModule,
    AttachmentsModule,
    IdempotencyModule,
    MoneyGuardModule,
    SearchSourcesModule,
    WorkflowModule,
  ],
  controllers: [InspectionController, MaterialInspectionController, ExternalRecordController],
  providers: [
    { provide: ExternalRecordRepository, useFactory: () => new ExternalRecordRepository() },
    {
      provide: ExternalRecordService,
      inject: [
        ExternalRecordRepository,
        InspectionRepository,
        QualityNumbering,
        MoneyGuard,
        AuditWriter,
      ],
      useFactory: (
        repository: ExternalRecordRepository,
        inspections: InspectionRepository,
        numbering: QualityNumbering,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
      ) =>
        new ExternalRecordService({
          repository,
          inspections,
          numbering,
          moneyGuard,
          audit,
          clock: systemClock,
        }),
    },
    { provide: InspectionRepository, useFactory: () => new InspectionRepository() },
    { provide: InspectionChecklists, useFactory: () => new BuiltInChecklists() },
    {
      provide: InspectionReviewers,
      useFactory: () => new InspectionReviewers(new ParticipationRepository()),
    },
    {
      provide: InspectionReads,
      inject: [InspectionRepository, WorkflowEngineService],
      useFactory: (repository: InspectionRepository, engine: WorkflowEngineService) =>
        new InspectionReads(
          repository,
          async (tx, instanceId, organisationId, userId) => {
            const { state } = await engine.get(tx, instanceId);
            const step = state.steps.find(
              (one) =>
                one.status === 'open' &&
                one.candidates.some(
                  (candidate) =>
                    candidate.userId === userId && candidate.organisationId === organisationId,
                ),
            );
            return step ? { stepId: step.id, rowVersion: step.rowVersion } : null;
          },
          systemClock,
        ),
    },
    {
      provide: InspectionService,
      inject: [
        InspectionRepository,
        InspectionReads,
        QualityNumbering,
        InspectionChecklists,
        MoneyGuard,
        AuditWriter,
      ],
      useFactory: (
        repository: InspectionRepository,
        reads: InspectionReads,
        numbering: QualityNumbering,
        checklists: InspectionChecklists,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
      ) =>
        new InspectionService({
          repository,
          reads,
          numbering,
          checklists,
          moneyGuard,
          audit,
          clock: systemClock,
        }),
    },
    {
      provide: InspectionBookingService,
      inject: [
        InspectionRepository,
        InspectionReads,
        InspectionReviewers,
        WorkflowEngineService,
        MoneyGuard,
        AuditWriter,
      ],
      useFactory: (
        repository: InspectionRepository,
        reads: InspectionReads,
        reviewers: InspectionReviewers,
        engine: WorkflowEngineService,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
      ) =>
        new InspectionBookingService({
          repository,
          reads,
          reviewers,
          engine,
          moneyGuard,
          audit,
          clock: systemClock,
        }),
    },
    {
      provide: InspectionCommands,
      inject: [InspectionReads, IdempotencyService],
      useFactory: (reads: InspectionReads, idempotency: IdempotencyService) =>
        new InspectionCommands(reads, idempotency),
    },
    {
      provide: InspectionWorkflow,
      inject: [InspectionRepository, InspectionReviewers, MaterialInspectionRegistry],
      useFactory: (
        repository: InspectionRepository,
        reviewers: InspectionReviewers,
        outcomes: MaterialInspectionRegistry,
      ) => new InspectionWorkflow(repository, reviewers, systemClock, outcomes),
    },
    {
      provide: QualityNumbering,
      inject: [NumberingService],
      useFactory: (numbering: NumberingService): QualityNumbering =>
        new PlatformQualityNumbering(numbering),
    },
  ],
  exports: [QualityNumbering],
})
export class QualityModule implements OnModuleInit {
  constructor(
    @Inject(WorkflowRegistry) private readonly workflows: WorkflowRegistry,
    @Inject(InspectionWorkflow) private readonly inspections: InspectionWorkflow,
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
    @Inject(Database) private readonly database: Database,
    @Inject(ExternalRecordRepository) private readonly external: ExternalRecordRepository,
    @Inject(InspectionRepository) private readonly repository: InspectionRepository,
    @Inject(SearchSourceRegistry) private readonly search: SearchSourceRegistry,
    @Inject(ApprovedMaterialRegistry) private readonly materials: ApprovedMaterialRegistry,
    @Inject(MaterialInspectionRegistry)
    private readonly materialInspections: MaterialInspectionRegistry,
  ) {}

  onModuleInit(): void {
    for (const one of inspectionRegistrations(this.inspections)) this.workflows.register(one);
    this.attachable.register(externalRecordAttachments(this.database, this.external));
    this.search.register(inspectionSearchSource(this.repository));
    this.materials.register(approvedMaterialSource(this.repository));
    this.materialInspections.register(materialInspectionSource);
  }
}
