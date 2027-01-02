import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { CalendarService } from '../../../platform/calendar/calendar.service.js';
import { Database } from '../../../platform/database/database.js';
import { systemClock } from '../../../platform/events/clock.js';
import { IdempotencyModule } from '../../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../../platform/idempotency/index.js';
import { MoneyGuard, MoneyGuardModule } from '../../../platform/money-guard/index.js';
import { NumberingService } from '../../../platform/numbering/index.js';
import { PinSources, PinSourcesModule } from '../../../platform/pins/pin-sources.js';
import { AttachableRecordRegistry } from '../../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../../attachments/attachments.module.js';
import {
  WorkflowEngineService,
  WorkflowModule,
  WorkflowRegistry,
} from '../../platform/workflow/index.js';
import { InspectionRepository } from '../inspections/inspection.repository.js';
import { NcrRepository } from '../ncr/ncr.repository.js';
import { PlatformQualityNumbering } from '../quality.numbering.js';
import { SnagChoiceReads } from './snag.choices.js';
import { SnagCommands, SnagController, SnagListCommands } from './snag.controller.js';
import { SnagReads } from './snag.read.js';
import {
  buildSnagWorkflow,
  snagAttachments,
  snagPinSource,
  snagRegistration,
} from './snag.registration.js';
import { SnagRepository } from './snag.repository.js';
import { SnagService } from './snag.service.js';

/** Snags and snag lists (design `docs/design/04-quality.md` §2.8, §3.4). */
@Module({
  imports: [
    AttachmentsModule,
    IdempotencyModule,
    MoneyGuardModule,
    PinSourcesModule,
    WorkflowModule,
  ],
  controllers: [SnagController],
  providers: [
    { provide: SnagRepository, useFactory: () => new SnagRepository() },
    {
      provide: SnagReads,
      inject: [SnagRepository, WorkflowEngineService],
      useFactory: (repository: SnagRepository, engine: WorkflowEngineService) =>
        new SnagReads(
          repository,
          new InspectionRepository(),
          (tx, instanceId, organisationId, userId) =>
            engine.openStepFor(tx, instanceId, { organisationId, userId }),
          new NcrRepository(),
        ),
    },
    {
      provide: SnagChoiceReads,
      inject: [SnagRepository],
      useFactory: (repository: SnagRepository) =>
        new SnagChoiceReads(repository, new InspectionRepository()),
    },
    {
      provide: SnagService,
      inject: [
        SnagRepository,
        SnagReads,
        NumberingService,
        CalendarService,
        WorkflowEngineService,
        MoneyGuard,
        AuditWriter,
      ],
      useFactory: (
        repository: SnagRepository,
        reads: SnagReads,
        numbering: NumberingService,
        calendars: CalendarService,
        engine: WorkflowEngineService,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
      ) =>
        new SnagService({
          repository,
          reads,
          places: new InspectionRepository(),
          parties: new NcrRepository(),
          numbering: new PlatformQualityNumbering(numbering),
          calendars,
          engine,
          moneyGuard,
          audit,
          clock: systemClock,
        }),
    },
    {
      provide: SnagCommands,
      inject: [SnagReads, IdempotencyService],
      useFactory: (reads: SnagReads, idempotency: IdempotencyService) =>
        new SnagCommands(reads, idempotency),
    },
    {
      provide: SnagListCommands,
      inject: [SnagReads, IdempotencyService],
      useFactory: (reads: SnagReads, idempotency: IdempotencyService) =>
        new SnagListCommands(
          { detail: (tx, caller, id) => reads.listRecordOf(tx, caller, id) },
          idempotency,
        ),
    },
  ],
})
export class SnagModule implements OnModuleInit {
  constructor(
    @Inject(WorkflowRegistry) private readonly workflows: WorkflowRegistry,
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
    @Inject(PinSources) private readonly pins: PinSources,
    @Inject(Database) private readonly database: Database,
    @Inject(SnagRepository) private readonly repository: SnagRepository,
  ) {}

  onModuleInit(): void {
    this.workflows.register(snagRegistration(buildSnagWorkflow()));
    this.attachable.register(snagAttachments(this.database, this.repository));
    this.pins.register(snagPinSource(this.repository));
  }
}
