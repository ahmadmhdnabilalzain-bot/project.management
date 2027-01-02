import { AssistantTools } from '../../platform/assistant-tools/registry.js';
import { Database } from '../../platform/database/database.js';
import { inspectionListTool } from './inspections/inspection.assistant-tool.js';
import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { systemClock } from '../../platform/events/clock.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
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
import { InspectionFiles, inspectionFileRecords } from './inspections/inspection.files.js';
import { inspectionRegistrations } from './inspections/inspection.registration.js';
import { InspectionRepository } from './inspections/inspection.repository.js';
import { InspectionReviewers } from './inspections/inspection.reviewers.js';
import { InspectionService } from './inspections/inspection.service.js';
import { InspectionWorkflow } from './inspections/inspection.workflow.js';
import { externalRecordAttachments } from './external-records/external-record.attachments.js';
import { ExternalRecordController } from './external-records/external-record.controller.js';
import { ExternalRecordRepository } from './external-records/external-record.repository.js';
import { ExternalRecordService } from './external-records/external-record.service.js';
import { PlatformQualityNumbering, QualityNumbering } from './quality.numbering.js';
import { SearchSourceRegistry, SearchSourcesModule } from '../../platform/search/index.js';
import { inspectionSearchSource } from './inspections/inspection.search.js';

/**
 * Quality: inspections (WIR and MIR), NCRs and snags (spec 04, design `docs/design/04-quality.md`).
 * Work inspection requests with booking and result (`inspections/`) and non-conformance reports
 * (`ncr/`, its own module) are built. References come from the platform `NumberingService` through the `QualityNumbering`
 * port. Registered in `modules/registry.ts`.
 */
@Module({
  imports: [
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
      provide: InspectionFiles,
      inject: [AuditWriter],
      useFactory: (audit: AuditWriter) => new InspectionFiles(new RecordGrantService(audit)),
    },
    {
      provide: InspectionService,
      inject: [
        InspectionFiles,
        InspectionRepository,
        InspectionReads,
        QualityNumbering,
        InspectionChecklists,
        MoneyGuard,
        AuditWriter,
      ],
      useFactory: (
        files: InspectionFiles,
        repository: InspectionRepository,
        reads: InspectionReads,
        numbering: QualityNumbering,
        checklists: InspectionChecklists,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
      ) =>
        new InspectionService({
          files,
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
        InspectionFiles,
        InspectionRepository,
        InspectionReads,
        InspectionReviewers,
        WorkflowEngineService,
        MoneyGuard,
        AuditWriter,
      ],
      useFactory: (
        files: InspectionFiles,
        repository: InspectionRepository,
        reads: InspectionReads,
        reviewers: InspectionReviewers,
        engine: WorkflowEngineService,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
      ) =>
        new InspectionBookingService({
          files,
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
      inject: [InspectionRepository, InspectionReviewers],
      useFactory: (repository: InspectionRepository, reviewers: InspectionReviewers) =>
        new InspectionWorkflow(repository, reviewers, systemClock),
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
    @Inject(AssistantTools) private readonly tools: AssistantTools,
    @Inject(InspectionReads) private readonly reads: InspectionReads,
  ) {}

  onModuleInit(): void {
    this.tools.register(inspectionListTool(this.reads, this.database));
    for (const one of inspectionRegistrations(this.inspections)) this.workflows.register(one);
    this.attachable.register(externalRecordAttachments(this.database, this.external));
    this.attachable.register(inspectionFileRecords(this.database, 'work'));
    this.attachable.register(inspectionFileRecords(this.database, 'material'));
    this.search.register(inspectionSearchSource(this.repository));
  }
}
