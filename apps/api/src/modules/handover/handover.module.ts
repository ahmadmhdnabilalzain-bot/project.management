import { Outbox } from '../../platform/events/outbox.js';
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
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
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
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { CloseoutExceptionService } from './closeout-exception.service.js';
import { CloseoutItemController } from './closeout-item.controller.js';
import { CloseoutItemService } from './closeout-item.service.js';
import { CloseoutSubmissionService } from './closeout-submission.service.js';
import { closeoutAttachments } from './closeout.attachments.js';
import { HandoverAttestationService } from './handover-attestation.service.js';
import { HandoverMeterService } from './handover-meter.service.js';
import { HandoverSettingsService } from './handover-settings.service.js';
import { HandoverAccess } from './handover.access.js';
import { HandoverCommands } from './handover.commands.js';
import { HandoverController } from './handover.controller.js';
import { handoverRegistrations } from './review/closeout-review.registration.js';
import { SignableRecords } from '../signatures/services/signable-records.js';
import { SigningModule } from '../signatures/signing.module.js';
import { TocCommands } from './toc/toc.commands.js';
import { TocController } from './toc/toc.controller.js';
import { ParticipationRepository } from '../auth-session/index.js';
import { CloseoutDeciders } from './review/closeout-deciders.js';
import { tocRegistration } from './toc/toc.registration.js';
import { signableToc } from './toc/toc-signable.js';
import { TocService } from './toc/toc.service.js';

/** The handover package (`docs/design/handover-and-taking-over.md`, slices M15-1a to M15-3a). */
@Module({
  imports: [
    AsBuiltDrawingsModule,
    AttachmentsModule,
    AuthorityOutputsModule,
    IdempotencyModule,
    MoneyGuardModule,
    NumberingModule,
    SigningModule,
    WorkflowModule,
  ],
  controllers: [CloseoutItemController, HandoverController, TocController],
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
      provide: HandoverCommands,
      inject: [
        CloseoutItemService,
        CloseoutSubmissionService,
        CloseoutExceptionService,
        HandoverAttestationService,
        IdempotencyService,
        HandoverAccess,
        Database,
      ],
      useFactory: (
        items: CloseoutItemService,
        submissions: CloseoutSubmissionService,
        exceptions: CloseoutExceptionService,
        attestations: HandoverAttestationService,
        idempotency: IdempotencyService,
        access: HandoverAccess,
        database: Database,
      ) =>
        new HandoverCommands({
          items,
          submissions,
          exceptions,
          attestations,
          idempotency,
          access,
          database,
        }),
    },
    {
      provide: TocService,
      inject: [
        HandoverAccess,
        AuditWriter,
        MoneyGuard,
        NumberingService,
        WorkflowEngineService,
        AuthorityOutputs,
      ],
      useFactory: (
        access: HandoverAccess,
        audit: AuditWriter,
        moneyGuard: MoneyGuard,
        numbering: NumberingService,
        engine: WorkflowEngineService,
        authority: AuthorityOutputs,
      ) =>
        new TocService({
          access,
          deciders: new CloseoutDeciders(new ParticipationRepository()),
          audit,
          moneyGuard,
          numbering,
          engine,
          authority,
          grants: new RecordGrantService(audit),
          outbox: new Outbox(),
          clock: systemClock,
        }),
    },
    {
      provide: TocCommands,
      inject: [TocService, IdempotencyService, HandoverAccess, Database],
      useFactory: (
        tocs: TocService,
        idempotency: IdempotencyService,
        access: HandoverAccess,
        database: Database,
      ) => new TocCommands(tocs, idempotency, access, database),
    },
  ],
})
export class HandoverModule implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
    @Inject(WorkflowRegistry) private readonly workflows: WorkflowRegistry,
    @Inject(SignableRecords) private readonly signable: SignableRecords,
    @Inject(AuthorityOutputs) private readonly authority: AuthorityOutputs,
  ) {}

  onModuleInit(): void {
    this.attachable.register(closeoutAttachments(this.database));
    for (const registration of handoverRegistrations()) this.workflows.register(registration);
    this.workflows.register(tocRegistration(this.authority));
    this.signable.register(signableToc);
  }
}
