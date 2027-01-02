import { AssistantTools } from '../../platform/assistant-tools/registry.js';
import { Database } from '../../platform/database/database.js';
import { inspectionListTool } from './inspections/inspection.assistant-tool.js';
import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Outbox } from '../../platform/events/outbox.js';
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
import { HoldPointRepository } from './inspections/hold-point.repository.js';
import { InspectionBookingService } from './inspections/inspection-booking.service.js';
import { InspectionCommands } from './inspections/inspection.commands.js';
import { InspectionController } from './inspections/inspection.controller.js';
import { InspectionReads } from './inspections/inspection.read.js';
import { inspectionRegistration } from './inspections/inspection.registration.js';
import { InspectionRepository } from './inspections/inspection.repository.js';
import { InspectionReviewers } from './inspections/inspection.reviewers.js';
import { InspectionService } from './inspections/inspection.service.js';
import { InspectionWorkflow } from './inspections/inspection.workflow.js';
import { PlatformQualityNumbering, QualityNumbering } from './quality.numbering.js';
import { engineRecordSigning } from '../signatures/services/engine-record-signing.js';
import { SignableRecords } from '../signatures/services/signable-records.js';
import { SigningModule } from '../signatures/signing.module.js';
import { inspectionSigningSource } from './inspections/inspection.signing.js';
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
    IdempotencyModule,
    MoneyGuardModule,
    SearchSourcesModule,
    SigningModule,
    WorkflowModule,
  ],
  controllers: [InspectionController],
  providers: [
    HoldPointRepository,
    { provide: InspectionRepository, useFactory: () => new InspectionRepository() },
    { provide: InspectionChecklists, useFactory: () => new BuiltInChecklists() },
    {
      provide: InspectionReviewers,
      useFactory: () => new InspectionReviewers(new ParticipationRepository()),
    },
    {
      provide: InspectionReads,
      inject: [InspectionRepository, WorkflowEngineService, HoldPointRepository],
      useFactory: (
        repository: InspectionRepository,
        engine: WorkflowEngineService,
        points: HoldPointRepository,
      ) =>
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
            return step
              ? { stepId: step.id, stepKey: step.key, rowVersion: step.rowVersion }
              : null;
          },
          points,
        ),
    },
    {
      provide: InspectionService,
      inject: [
        InspectionRepository,
        InspectionReads,
        QualityNumbering,
        InspectionChecklists,
        HoldPointRepository,
        MoneyGuard,
        AuditWriter,
      ],
      useFactory: (
        repository: InspectionRepository,
        reads: InspectionReads,
        numbering: QualityNumbering,
        checklists: InspectionChecklists,
        holdPoints: HoldPointRepository,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
      ) =>
        new InspectionService({
          repository,
          reads,
          numbering,
          checklists,
          holdPoints,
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
        HoldPointRepository,
        WorkflowEngineService,
        MoneyGuard,
        AuditWriter,
      ],
      useFactory: (
        repository: InspectionRepository,
        reads: InspectionReads,
        reviewers: InspectionReviewers,
        holdPoints: HoldPointRepository,
        engine: WorkflowEngineService,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
      ) =>
        new InspectionBookingService({
          repository,
          reads,
          reviewers,
          holdPoints,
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
      inject: [InspectionRepository, InspectionReviewers, HoldPointRepository],
      useFactory: (
        repository: InspectionRepository,
        reviewers: InspectionReviewers,
        points: HoldPointRepository,
      ) =>
        new InspectionWorkflow(
          repository,
          reviewers,
          { points, outbox: new Outbox() },
          systemClock,
        ),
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
    @Inject(InspectionRepository) private readonly repository: InspectionRepository,
    @Inject(SearchSourceRegistry) private readonly search: SearchSourceRegistry,
    @Inject(AssistantTools) private readonly tools: AssistantTools,
    @Inject(InspectionReads) private readonly reads: InspectionReads,
    @Inject(Database) private readonly database: Database,
    @Inject(SignableRecords) private readonly signable: SignableRecords,
    @Inject(HoldPointRepository) private readonly holds: HoldPointRepository,
  ) {}

  onModuleInit(): void {
    this.tools.register(inspectionListTool(this.reads, this.database));
    this.workflows.register(inspectionRegistration(this.inspections));
    this.search.register(inspectionSearchSource(this.repository));
    this.signable.register(
      engineRecordSigning(inspectionSigningSource(this.repository, this.holds)),
    );
  }
}
