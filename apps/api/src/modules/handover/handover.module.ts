import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import type { DecideOptions } from '@pm/policy';
import { PinoLogger } from 'nestjs-pino';
import {
  AsBuiltDrawings,
  AsBuiltDrawingsModule,
} from '../../platform/as-built/as-built-drawings.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import {
  AuthorityOutputs,
  AuthorityOutputsModule,
} from '../../platform/authority-outputs/authority-outputs.js';
import { AUTHZ_OPTIONS } from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import { systemClock } from '../../platform/events/clock.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { MoneyGuard, MoneyGuardModule } from '../../platform/money-guard/index.js';
import { NumberingModule, NumberingService } from '../../platform/numbering/index.js';
import {
  WorkflowEngineService,
  WorkflowModule,
  WorkflowRegistry,
} from '../platform/workflow/index.js';
import {
  RecordTransmittals,
  RecordTransmittalsModule,
} from '../../platform/record-issue/record-transmittals.js';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { CloseoutExceptionService } from './closeout-exception.service.js';
import { CloseoutItemController } from './closeout-item.controller.js';
import { CloseoutItemService } from './closeout-item.service.js';
import { CloseoutSubmissionService } from './closeout-submission.service.js';
import { closeoutAttachments } from './closeout.attachments.js';
import { HandoverAttestationService } from './handover-attestation.service.js';
import { HandoverPackageIssueService } from './handover-package-issue.service.js';
import { HandoverMeterService } from './handover-meter.service.js';
import { HandoverSettingsService } from './handover-settings.service.js';
import { HandoverAccess } from './handover.access.js';
import { HandoverCommands } from './handover.commands.js';
import { HandoverController } from './handover.controller.js';
import { handoverRegistrations } from './review/closeout-review.registration.js';

/** The handover package (`docs/design/handover-and-taking-over.md`, slices M15-1a, M15-2a and M15-5a). */
@Module({
  imports: [
    AsBuiltDrawingsModule,
    AttachmentsModule,
    AuthorityOutputsModule,
    IdempotencyModule,
    MoneyGuardModule,
    NumberingModule,
    RecordTransmittalsModule,
    WorkflowModule,
  ],
  controllers: [CloseoutItemController, HandoverController],
  providers: [
    {
      provide: HandoverAccess,
      inject: [PinoLogger, { token: AUTHZ_OPTIONS, optional: true }],
      useFactory: (logger: PinoLogger, policy?: DecideOptions) => {
        logger.setContext(HandoverAccess.name);
        return new HandoverAccess(policy ?? {}, logger);
      },
    },
    {
      provide: CloseoutItemService,
      inject: [
        HandoverAccess,
        AuditWriter,
        MoneyGuard,
        NumberingService,
        WorkflowEngineService,
        CursorSigner,
      ],
      useFactory: (
        access: HandoverAccess,
        audit: AuditWriter,
        moneyGuard: MoneyGuard,
        numbering: NumberingService,
        engine: WorkflowEngineService,
        cursors: CursorSigner,
      ) =>
        new CloseoutItemService({
          access,
          audit,
          moneyGuard,
          numbering,
          engine,
          clock: systemClock,
          cursors,
        }),
    },
    {
      provide: CloseoutSubmissionService,
      inject: [HandoverAccess, AuditWriter, MoneyGuard, AsBuiltDrawings, WorkflowEngineService],
      useFactory: (
        access: HandoverAccess,
        audit: AuditWriter,
        moneyGuard: MoneyGuard,
        asBuilt: AsBuiltDrawings,
        engine: WorkflowEngineService,
      ) =>
        new CloseoutSubmissionService({
          access,
          audit,
          moneyGuard,
          asBuilt,
          engine,
          clock: systemClock,
        }),
    },
    {
      provide: CloseoutExceptionService,
      inject: [HandoverAccess, AuditWriter, MoneyGuard, WorkflowEngineService],
      useFactory: (
        access: HandoverAccess,
        audit: AuditWriter,
        moneyGuard: MoneyGuard,
        engine: WorkflowEngineService,
      ) => new CloseoutExceptionService({ access, audit, moneyGuard, engine, clock: systemClock }),
    },
    {
      provide: HandoverSettingsService,
      inject: [HandoverAccess, AuditWriter],
      useFactory: (access: HandoverAccess, audit: AuditWriter) =>
        new HandoverSettingsService({ access, audit, clock: systemClock }),
    },
    {
      provide: HandoverMeterService,
      inject: [HandoverAccess, HandoverSettingsService, AuthorityOutputs],
      useFactory: (
        access: HandoverAccess,
        settings: HandoverSettingsService,
        authority: AuthorityOutputs,
      ) => new HandoverMeterService({ access, settings, authority }),
    },
    {
      provide: HandoverAttestationService,
      inject: [HandoverAccess, AuditWriter, MoneyGuard],
      useFactory: (access: HandoverAccess, audit: AuditWriter, moneyGuard: MoneyGuard) =>
        new HandoverAttestationService({ access, audit, moneyGuard, clock: systemClock }),
    },
    {
      provide: HandoverPackageIssueService,
      inject: [HandoverAccess, AuditWriter, NumberingService, RecordTransmittals],
      useFactory: (
        access: HandoverAccess,
        audit: AuditWriter,
        numbering: NumberingService,
        transmittals: RecordTransmittals,
      ) =>
        new HandoverPackageIssueService({
          access,
          audit,
          numbering,
          transmittals,
          clock: systemClock,
        }),
    },
    {
      provide: HandoverCommands,
      inject: [
        CloseoutItemService,
        CloseoutSubmissionService,
        CloseoutExceptionService,
        HandoverAttestationService,
        HandoverPackageIssueService,
        IdempotencyService,
        HandoverAccess,
        Database,
      ],
      useFactory: (
        items: CloseoutItemService,
        submissions: CloseoutSubmissionService,
        exceptions: CloseoutExceptionService,
        attestations: HandoverAttestationService,
        packageIssues: HandoverPackageIssueService,
        idempotency: IdempotencyService,
        access: HandoverAccess,
        database: Database,
      ) =>
        new HandoverCommands({
          items,
          submissions,
          exceptions,
          attestations,
          packageIssues,
          idempotency,
          access,
          database,
        }),
    },
  ],
})
export class HandoverModule implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
    @Inject(WorkflowRegistry) private readonly workflows: WorkflowRegistry,
  ) {}

  onModuleInit(): void {
    this.attachable.register(closeoutAttachments(this.database));
    for (const registration of handoverRegistrations()) this.workflows.register(registration);
  }
}
