import { TransmittalChoicesReader } from './transmittals/transmittal.choices.js';
import { TransmittalSheets } from './transmittals/transmittal-sheet.js';
import { transmittalSheetFiles } from './transmittals/transmittal.attachments.js';
import { ConstructionIssue } from './transmittals/construction-issue.js';
import { TransmittalIssuer } from './transmittals/transmittal.issuer.js';
import { TransmittalSendController } from './transmittals/transmittal-send.controller.js';
import { TransmittalSender } from './transmittals/transmittal.sender.js';
import { DistributionListController } from './transmittals/distribution-list.controller.js';
import { DistributionListService } from './transmittals/distribution-list.service.js';
import { TransmittalController } from './transmittals/transmittal.controller.js';
import { TransmittalRepository } from './transmittals/transmittal.repository.js';
import { TransmittalService } from './transmittals/transmittal.service.js';
import { AssistantTools } from '../../platform/assistant-tools/registry.js';
import { rfiListTool } from './rfis/rfi.assistant-tool.js';
import { submittalListTool } from './submittals/submittal.assistant-tool.js';
import type { ModuleSwitches } from '@pm/contracts';
import { Inject, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { CalendarService, DrizzleCalendarSettings } from '../../platform/calendar/index.js';
import { Database } from '../../platform/database/database.js';
import { type Clock, systemClock } from '../../platform/events/clock.js';
import { MoneyGuard, MoneyGuardModule } from '../../platform/money-guard/index.js';
import { CloseoutController } from './closeout/closeout.controller.js';
import { CloseoutRepository } from './closeout/closeout.repository.js';
import { CloseoutService } from './closeout/closeout.service.js';
import { DrawingNotesController } from './notes/drawing-notes.controller.js';
import { DrawingNotesRepository } from './notes/drawing-notes.repository.js';
import { DrawingNotesService } from './notes/drawing-notes.service.js';
import { MarkupController } from './markup/markup.controller.js';
import { MarkupRepository } from './markup/markup.repository.js';
import { MarkupService } from './markup/markup.service.js';
import { Outbox } from '../../platform/events/outbox.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { NumberingService } from '../../platform/numbering/numbering.service.js';
import { PartyShortCodes } from '../../platform/numbering/party-short-codes.js';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { RecordFileLinks } from '../attachments/record-file-links.js';
import { RetiredObjects } from '../attachments/retired-objects.js';
import {
  InstanceRepository,
  WorkflowEngineService,
  WorkflowModule,
  WorkflowRegistry,
} from '../platform/workflow/index.js';
import { SpecSectionController } from './spec-sections/spec-section.controller.js';
import { SpecSectionService } from './spec-sections/spec-section.service.js';
import { SignableRecords } from '../signatures/services/signable-records.js';
import { SignatureHistory } from '../signatures/services/signature-history.js';
import { SigningModule } from '../signatures/signing.module.js';
import { rfiAnswerFiles, rfiFiles } from './rfis/rfi.attachments.js';
import { RFI_CLOCK, RfiController } from './rfis/rfi.controller.js';
import { RfiCommands } from './rfis/rfi.commands.js';
import { RfiRepository } from './rfis/rfi.repository.js';
import { rfiSearchSource } from './rfis/rfi.search.js';
import { drawingSearchSource } from './register/drawing.search.js';
import { submittalSearchSource } from './submittals/submittal.search.js';
import { SearchSourceRegistry, SearchSourcesModule } from '../../platform/search/index.js';
import { RfiService } from './rfis/rfi.service.js';
import {
  AsBuiltDrawings,
  AsBuiltDrawingsModule,
} from '../../platform/as-built/as-built-drawings.js';
import { PinSources, PinSourcesModule } from '../../platform/pins/pin-sources.js';
import { asBuiltDrawingSource } from './register/as-built.source.js';
import { MODULE_SWITCHES } from '../../platform/modules/module-switches.token.js';
import { pinHooks } from './pins/pin-hooks.js';
import { PinController } from './pins/pins.controller.js';
import { PinService } from './pins/pins.service.js';
import { SHEET_SIZES, type SheetSizes, recordedSheets } from './pins/sheet-sizes.js';
import { APP_CONFIG, type AppConfig } from '../../config/index.js';
import {
  createOverlayCompositor,
  type PrintCompositor,
} from '../../platform/documents/overlay/sandbox.js';
import { ObjectStorage } from '../../platform/storage/index.js';
import { DrawingPrintService } from './register/drawing-print.service.js';
import { PRINT_COMPOSITOR } from './register/print-compositor.js';
import { printFonts } from './register/print-fonts.js';
import { printSlots } from './register/print-slots.js';
import { drawingRevisionAttachments } from './register/drawing.attachments.js';
import { DrawingController } from './register/drawing.controller.js';
import { setDrawingResourceDatabase } from './register/drawing.resource.js';
import { ParticipationRepository } from '../auth-session/index.js';
import { DRAWING_APPROVAL, type DrawingApproval } from './register/drawing-approval.js';
import { approvedSubmittalBehind } from './submittals/drawing-approval.js';
import { DrawingService } from './register/drawing.service.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { submittalRevisionFiles } from './submittals/submittal-attachments.js';
import { submittalDays } from './submittals/submittal-days.js';
import { signableSubmittalWith } from './submittals/submittal-signable.js';
import { SubmittalDraftService } from './submittals/submittal-draft.service.js';
import { SubmittalFileRepository } from './submittals/submittal-file.repository.js';
import { SubmittalFileService } from './submittals/submittal-file.service.js';
import { copyRequests } from './submittals/submittal-copy-requests.js';
import { SubmittalLifecycleService } from './submittals/submittal-lifecycle.service.js';
import { SubmittalReviewRepository } from './submittals/submittal-review.repository.js';
import { SubmittalReviewSheets } from './submittals/submittal-review-sheet.js';
import { SubmittalReviewersRepository } from './submittals/submittal-reviewers.repository.js';
import { submittalSignatureReading } from './submittals/submittal-signature.reading.js';
import { SubmittalSignatureService } from './submittals/submittal-signature.service.js';
import { SubmittalSubmitService } from './submittals/submittal-submit.service.js';
import { SubmittalDocumentRequests } from './submittals/submittal-document-requests.js';
import { SubmittalCommands } from './submittals/submittal.commands.js';
import { ContactAddresses } from './sends/contact-address.js';
import { SubcontractorSendController } from './sends/send.controller.js';
import { SendRepository } from './sends/send.repository.js';
import { SubcontractorSends } from './sends/send.service.js';
import { SubmittalController } from './submittals/submittal.controller.js';
import { PrecheckController } from './submittals/precheck/precheck.controller.js';
import { MarkupSealing } from './markup/markup.sealing.js';
import {
  DEVIATION_REGISTER,
  type DeviationRegister,
  noDeviationRegister,
} from './submittals/deviation-register.port.js';
import { PrecheckService } from './submittals/precheck/precheck.service.js';
import { BaselineController } from './baselines/baseline.controller.js';
import { BaselineService } from './baselines/baseline.service.js';
import { RoutingRuleController } from './submittals/routing/routing-rule.controller.js';
import { RoutingRuleService } from './submittals/routing/routing-rule.service.js';
import { SHEET_READER } from './submittals/precheck/sheet-text.js';
import { checkSlots } from './submittals/precheck/check-slots.js';
import type { SheetTextReader } from '../../platform/documents/overlay/sandbox.js';
import { SubmittalRepository } from './submittals/submittal.repository.js';
import {
  buildSubmittalTransmittals,
  submittalRegistration,
} from './submittals/submittal.registration.js';
import {
  MATERIAL_SAMPLES,
  type MaterialSamples,
  noMaterialSamples,
} from './submittals/material-samples.port.js';
import { SubmittalWorkflow } from './submittals/submittal.workflow.js';
import { LocationController } from './submittals/location.controller.js';
import { WorkPackageChoices } from './submittals/work-package-choices.js';
import { ProjectStructureModule } from '../project-structure/project-structure.module.js';
import { WorkPackageController } from './submittals/work-package.controller.js';

const CLOCK = Symbol('DOCUMENT_CONTROL_CLOCK');
const calendars = new CalendarService(new DrizzleCalendarSettings());

/**
 * Document control (spec 02, design `docs/design/02-document-control.md`). Each slice adds its
 * directory and wires it here; a table adds its class to `document-control.table-classes.ts`.
 * So far: the drawing register, and submittals with their review, recall and later revisions.
 */
@Module({
  imports: [
    SearchSourcesModule,
    AttachmentsModule,
    IdempotencyModule,
    MoneyGuardModule,
    ProjectStructureModule,
    AsBuiltDrawingsModule,
    PinSourcesModule,
    SigningModule,
    WorkflowModule,
  ],
  controllers: [
    TransmittalController,
    DistributionListController,
    TransmittalSendController,
    CloseoutController,
    DrawingController,
    DrawingNotesController,
    LocationController,
    MarkupController,
    PinController,
    RfiController,
    SpecSectionController,
    PrecheckController,
    BaselineController,
    RoutingRuleController,
    SubcontractorSendController,
    SubmittalController,
    WorkPackageController,
  ],
  providers: [
    {
      provide: TransmittalIssuer,
      inject: [NumberingService, RecordGrantService, AuditWriter, CLOCK, Outbox],
      useFactory: (
        numbering: NumberingService,
        grants: RecordGrantService,
        audit: AuditWriter,
        clock: Clock,
        outbox: Outbox,
      ) => {
        const sheets = new TransmittalSheets(outbox);
        return new TransmittalIssuer({ numbering, grants, audit, clock, sheets });
      },
    },
    {
      provide: TransmittalChoicesReader,
      inject: [Database],
      useFactory: (database: Database) => new TransmittalChoicesReader(database),
    },
    {
      provide: TransmittalSender,
      inject: [IdempotencyService, TransmittalIssuer, TransmittalService, CLOCK],
      useFactory: (
        idempotency: IdempotencyService,
        issuer: TransmittalIssuer,
        transmittals: TransmittalService,
        clock: Clock,
      ) => new TransmittalSender({ idempotency, issuer, transmittals, clock }),
    },
    {
      provide: DistributionListService,
      inject: [Database, AuditWriter, CLOCK],
      useFactory: (database: Database, audit: AuditWriter, clock: Clock) =>
        new DistributionListService({ database, audit, clock }),
    },
    {
      provide: TransmittalService,
      inject: [Database, AuditWriter, CLOCK],
      useFactory: (database: Database, audit: AuditWriter, clock: Clock) =>
        new TransmittalService({
          database,
          repository: new TransmittalRepository(),
          audit,
          clock,
        }),
    },
    { provide: DRAWING_APPROVAL, useValue: approvedSubmittalBehind },
    { provide: SHEET_SIZES, useValue: recordedSheets },
    {
      provide: PinService,
      inject: [PinSources, MODULE_SWITCHES, SHEET_SIZES, AuditWriter, CursorSigner],
      useFactory: (
        sources: PinSources,
        switches: ModuleSwitches,
        sizes: SheetSizes,
        audit: AuditWriter,
        cursors: CursorSigner,
      ) => new PinService({ sources, switches, sizes, audit, cursors }),
    },
    {
      provide: DrawingService,
      inject: [
        Database,
        NumberingService,
        AuditWriter,
        RecordFileLinks,
        DRAWING_APPROVAL,
        SHEET_SIZES,
        Outbox,
        TransmittalIssuer,
      ],
      useFactory: (
        database: Database,
        numbering: NumberingService,
        audit: AuditWriter,
        links: RecordFileLinks,
        approval: DrawingApproval,
        sizes: SheetSizes,
        outbox: Outbox,
        issuer: TransmittalIssuer,
      ) =>
        new DrawingService(
          database,
          numbering,
          new RecordGrantService(audit),
          audit,
          links,
          approval,
          pinHooks(sizes, outbox),
          undefined,
          new ConstructionIssue(issuer, audit),
        ),
    },
    { provide: CLOCK, useValue: systemClock },
    { provide: RFI_CLOCK, useExisting: CLOCK },
    {
      provide: RfiService,
      inject: [
        Database,
        RecordGrantService,
        NumberingService,
        AuditWriter,
        Outbox,
        CLOCK,
        PinoLogger,
      ],
      useFactory: (
        database: Database,
        grants: RecordGrantService,
        numbering: NumberingService,
        audit: AuditWriter,
        outbox: Outbox,
        clock: Clock,
        logger: PinoLogger,
      ) => {
        logger.setContext(RfiService.name);
        return new RfiService({
          database,
          repository: new RfiRepository(),
          grants,
          numbering,
          audit,
          outbox,
          calendar: (tx) => calendars.forTenant(tx),
          clock,
          logger,
        });
      },
    },
    {
      provide: RfiCommands,
      inject: [RfiService, IdempotencyService, CLOCK],
      useFactory: (rfis: RfiService, idempotency: IdempotencyService, clock: Clock) =>
        new RfiCommands(rfis, idempotency, clock),
    },
    {
      // Less memory than a background job: this runs beside the API.
      provide: PRINT_COMPOSITOR,
      useFactory: () =>
        createOverlayCompositor({
          limits: { timeoutMs: 30_000, maxMemoryBytes: 384 * 1024 * 1024 },
        }),
    },
    {
      provide: DrawingPrintService,
      inject: [Database, ObjectStorage, PRINT_COMPOSITOR, AuditWriter, Outbox, CLOCK, APP_CONFIG],
      useFactory: (
        database: Database,
        storage: ObjectStorage,
        compositor: PrintCompositor,
        audit: AuditWriter,
        outbox: Outbox,
        clock: Clock,
        config: AppConfig,
      ) =>
        new DrawingPrintService({
          database,
          storage,
          compositor,
          fonts: printFonts(),
          audit,
          outbox,
          slots: printSlots(3),
          clock,
          webOrigin: config.auth?.publicOrigin,
        }),
    },
    {
      provide: WorkPackageChoices,
      inject: [Database, CursorSigner],
      useFactory: (database: Database, cursors: CursorSigner) =>
        new WorkPackageChoices(database, cursors),
    },
    { provide: SubmittalRepository, useFactory: () => new SubmittalRepository() },
    {
      provide: SpecSectionService,
      inject: [SubmittalRepository, AuditWriter, CursorSigner],
      useFactory: (submittals: SubmittalRepository, audit: AuditWriter, cursors: CursorSigner) =>
        new SpecSectionService({
          submittals,
          closeout: new CloseoutRepository(),
          audit,
          cursors,
        }),
    },
    {
      provide: CloseoutService,
      inject: [Database, MoneyGuard, AuditWriter],
      useFactory: (database: Database, moneyGuard: MoneyGuard, audit: AuditWriter) =>
        new CloseoutService({
          database,
          repository: new CloseoutRepository(),
          revisions: new MarkupRepository(),
          reviews: new SubmittalReviewRepository(),
          moneyGuard,
          audit,
        }),
    },
    {
      provide: DrawingNotesService,
      inject: [Database, IdempotencyService, MoneyGuard, AuditWriter, CLOCK],
      useFactory: (
        database: Database,
        idempotency: IdempotencyService,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
        clock: Clock,
      ) =>
        new DrawingNotesService({
          database,
          repository: new DrawingNotesRepository(),
          idempotency,
          moneyGuard,
          audit,
          clock,
        }),
    },
    {
      provide: MarkupService,
      inject: [Database, IdempotencyService, MoneyGuard, AuditWriter, CLOCK],
      useFactory: (
        database: Database,
        idempotency: IdempotencyService,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
        clock: Clock,
      ) =>
        new MarkupService({
          database,
          repository: new MarkupRepository(),
          reviews: new SubmittalReviewRepository(),
          idempotency,
          moneyGuard,
          audit,
          clock,
        }),
    },
    {
      provide: SubmittalDraftService,
      inject: [
        Database,
        SubmittalRepository,
        RecordGrantService,
        AuditWriter,
        CLOCK,
        PinoLogger,
        WorkflowEngineService,
      ],
      useFactory: (
        database: Database,
        repository: SubmittalRepository,
        grants: RecordGrantService,
        audit: AuditWriter,
        clock: Clock,
        logger: PinoLogger,
        engine: WorkflowEngineService,
      ): SubmittalDraftService => {
        logger.setContext(SubmittalDraftService.name);
        return new SubmittalDraftService(
          database,
          repository,
          grants,
          audit,
          clock,
          logger,
          engine,
        );
      },
    },
    {
      provide: SubmittalFileService,
      inject: [SubmittalDraftService, RetiredObjects, AuditWriter],
      useFactory: (drafts: SubmittalDraftService, objects: RetiredObjects, audit: AuditWriter) =>
        new SubmittalFileService(drafts, new SubmittalFileRepository(), objects, audit),
    },
    {
      provide: SubmittalReviewersRepository,
      useFactory: () => new SubmittalReviewersRepository(new ParticipationRepository()),
    },
    { provide: DEVIATION_REGISTER, useValue: noDeviationRegister },
    // The register of approved samples is M16; until then nothing is published.
    { provide: MATERIAL_SAMPLES, useValue: noMaterialSamples },
    {
      provide: SubmittalWorkflow,
      inject: [
        RecordGrantService,
        SubmittalReviewersRepository,
        Outbox,
        CLOCK,
        NumberingService,
        AuditWriter,
        DEVIATION_REGISTER,
        MATERIAL_SAMPLES,
      ],
      useFactory: (
        grants: RecordGrantService,
        reviewers: SubmittalReviewersRepository,
        outbox: Outbox,
        clock: Clock,
        numbering: NumberingService,
        audit: AuditWriter,
        deviations: DeviationRegister,
        samples: MaterialSamples,
      ) => {
        const reviews = new SubmittalReviewRepository();
        return new SubmittalWorkflow(
          grants,
          reviewers,
          reviews,
          new SubmittalReviewSheets(outbox, reviews),
          buildSubmittalTransmittals(numbering, audit, clock, outbox),
          new MarkupSealing(deviations),
          submittalDays(clock),
          samples,
        );
      },
    },
    {
      provide: SubmittalSubmitService,
      inject: [
        SubmittalRepository,
        SubmittalReviewersRepository,
        SubmittalWorkflow,
        WorkflowEngineService,
        AuditWriter,
        CLOCK,
        PinoLogger,
        NumberingService,
        InstanceRepository,
      ],
      useFactory: (
        repository: SubmittalRepository,
        reviewers: SubmittalReviewersRepository,
        workflow: SubmittalWorkflow,
        engine: WorkflowEngineService,
        audit: AuditWriter,
        clock: Clock,
        logger: PinoLogger,
        numbering: NumberingService,
        instances: InstanceRepository,
      ) =>
        new SubmittalSubmitService({
          instances,
          repository,
          reviewers,
          workflow,
          engine,
          numbering,
          shortCodes: new PartyShortCodes(),
          audit,
          clock,
          logger,
        }),
    },
    { provide: InstanceRepository, useFactory: () => new InstanceRepository() },
    Outbox,
    {
      provide: SubmittalLifecycleService,
      inject: [
        SubmittalRepository,
        SubmittalWorkflow,
        WorkflowEngineService,
        InstanceRepository,
        RecordGrantService,
        AuditWriter,
        CLOCK,
        PinoLogger,
      ],
      useFactory: (
        repository: SubmittalRepository,
        workflow: SubmittalWorkflow,
        engine: WorkflowEngineService,
        instances: InstanceRepository,
        grants: RecordGrantService,
        audit: AuditWriter,
        clock: Clock,
        logger: PinoLogger,
      ) =>
        new SubmittalLifecycleService({
          repository,
          workflow,
          engine,
          instances,
          grants,
          audit,
          clock,
          logger,
        }),
    },
    {
      provide: SubmittalSignatureService,
      inject: [Database, SubmittalRepository, SignatureHistory],
      useFactory: (
        database: Database,
        repository: SubmittalRepository,
        history: SignatureHistory,
      ) =>
        new SubmittalSignatureService(
          database,
          repository,
          new SubmittalReviewRepository(),
          history,
        ),
    },
    { provide: InstanceRepository, useFactory: () => new InstanceRepository() },
    Outbox,
    {
      provide: SubmittalLifecycleService,
      inject: [
        SubmittalRepository,
        SubmittalWorkflow,
        WorkflowEngineService,
        InstanceRepository,
        RecordGrantService,
        AuditWriter,
        CLOCK,
        PinoLogger,
      ],
      useFactory: (
        repository: SubmittalRepository,
        workflow: SubmittalWorkflow,
        engine: WorkflowEngineService,
        instances: InstanceRepository,
        grants: RecordGrantService,
        audit: AuditWriter,
        clock: Clock,
        logger: PinoLogger,
      ) =>
        new SubmittalLifecycleService({
          repository,
          workflow,
          engine,
          instances,
          grants,
          audit,
          clock,
          logger,
        }),
    },
    {
      provide: SubmittalDocumentRequests,
      inject: [SubmittalRepository, IdempotencyService, Outbox, AuditWriter],
      useFactory: (
        repository: SubmittalRepository,
        idempotency: IdempotencyService,
        outbox: Outbox,
        audit: AuditWriter,
      ) => new SubmittalDocumentRequests({ repository, idempotency, outbox, audit }),
    },
    {
      provide: SubcontractorSends,
      inject: [
        Database,
        SubmittalRepository,
        IdempotencyService,
        AuditWriter,
        Outbox,
        MoneyGuard,
        APP_CONFIG,
        CLOCK,
      ],
      useFactory: (
        database: Database,
        submittals: SubmittalRepository,
        idempotency: IdempotencyService,
        audit: AuditWriter,
        outbox: Outbox,
        moneyGuard: MoneyGuard,
        config: AppConfig,
        clock: Clock,
      ) =>
        new SubcontractorSends({
          database,
          repository: new SendRepository(),
          submittals,
          idempotency,
          audit,
          outbox,
          moneyGuard,
          addresses:
            config.contactSealing === null ? null : new ContactAddresses(config.contactSealing),
          now: () => clock.now(),
        }),
    },
    {
      provide: SubmittalCommands,
      inject: [
        SubmittalDraftService,
        IdempotencyService,
        SubmittalSubmitService,
        SubmittalLifecycleService,
        Database,
        Outbox,
        PrecheckService,
      ],
      useFactory: (
        drafts: SubmittalDraftService,
        idempotency: IdempotencyService,
        sending: SubmittalSubmitService,
        lifecycle: SubmittalLifecycleService,
        database: Database,
        outbox: Outbox,
        checks: PrecheckService,
      ) =>
        new SubmittalCommands(
          drafts,
          idempotency,
          sending,
          lifecycle,
          copyRequests(database, outbox),
          checks,
        ),
    },
    {
      // Less memory than a background job: this runs beside the API.
      provide: SHEET_READER,
      useFactory: () =>
        createOverlayCompositor({
          limits: { timeoutMs: 20_000, maxMemoryBytes: 384 * 1024 * 1024 },
        }),
    },
    {
      provide: RoutingRuleService,
      inject: [Database, AuditWriter],
      useFactory: (database: Database, audit: AuditWriter) =>
        new RoutingRuleService(database, audit),
    },
    {
      provide: BaselineService,
      inject: [Database, AuditWriter],
      useFactory: (database: Database, audit: AuditWriter) => new BaselineService(database, audit),
    },
    {
      provide: PrecheckService,
      inject: [Database, ObjectStorage, AuditWriter, SubmittalRepository, SHEET_READER, PinoLogger],
      useFactory: (
        database: Database,
        storage: ObjectStorage,
        audit: AuditWriter,
        submittals: SubmittalRepository,
        reader: SheetTextReader,
        logger: PinoLogger,
      ) => {
        logger.setContext(PrecheckService.name);
        const slots = checkSlots();
        return new PrecheckService({
          database,
          storage,
          audit,
          submittals,
          reader,
          slots,
          logger,
        });
      },
    },
  ],
})
export class DocumentControlModule implements OnModuleInit, OnModuleDestroy {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
    @Inject(WorkflowRegistry) private readonly workflows: WorkflowRegistry,
    @Inject(SubmittalWorkflow) private readonly submittalWorkflow: SubmittalWorkflow,
    @Inject(SignableRecords) private readonly signable: SignableRecords,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AsBuiltDrawings) private readonly asBuilt: AsBuiltDrawings,
    @Inject(SubmittalRepository) private readonly submittals: SubmittalRepository,
    @Inject(SearchSourceRegistry) private readonly search: SearchSourceRegistry,
    @Inject(AssistantTools) private readonly tools: AssistantTools,
    @Inject(RfiService) private readonly rfis: RfiService,
    @Inject(SubmittalDraftService) private readonly register: SubmittalDraftService,
  ) {}

  onModuleInit(): void {
    this.asBuilt.provide(asBuiltDrawingSource);
    setDrawingResourceDatabase(this.database);
    this.tools.register(rfiListTool(this.rfis));
    this.tools.register(submittalListTool(this.register));
    this.attachable.register(drawingRevisionAttachments(this.database));
    this.attachable.register(submittalRevisionFiles(this.database));
    this.attachable.register(rfiFiles(this.database));
    this.attachable.register(rfiAnswerFiles(this.database));
    this.attachable.register(transmittalSheetFiles(this.database));
    this.workflows.register(submittalRegistration(this.submittalWorkflow));
    this.signable.register({
      ...signableSubmittalWith(submittalDays(this.clock)),
      reading: submittalSignatureReading(this.submittals, new SubmittalReviewRepository()),
    });
    this.search.register(drawingSearchSource());
    this.search.register(submittalSearchSource(this.submittals));
    this.search.register(rfiSearchSource(new RfiRepository()));
  }

  onModuleDestroy(): void {
    setDrawingResourceDatabase(undefined);
  }
}
