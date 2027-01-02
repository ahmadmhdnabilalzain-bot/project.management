import { CastingWindowController } from './casting/casting-window.controller.js';
import { CastingWindowRepository } from './casting/casting-window.repository.js';
import { CastingWindowService } from './casting/casting-window.service.js';
import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import {
  createRuleRegistry,
  DEMO_AUTHORITY_PACK,
  DEMO_CASTING_PACK,
  type RuleRegistry,
} from '@pm/rules';
import { PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { systemClock } from '../../platform/events/clock.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { MoneyGuard, MoneyGuardModule } from '../../platform/money-guard/index.js';
import { NumberingService } from '../../platform/numbering/numbering.service.js';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { ParticipationRepository } from '../auth-session/index.js';
import {
  WorkflowEngineService,
  WorkflowModule,
  WorkflowRegistry,
} from '../platform/workflow/index.js';
import { AuthorityRequirementGenerator } from './authority-requirement.generator.js';
import { AuthorityRequirementRepository } from './authority-requirement.repository.js';
import { RefreshAuthorityRequirementsJob } from './refresh-requirements.job.js';
import { Outbox } from '../../platform/events/outbox.js';
import { authorityAttachments } from './register/authority.attachments.js';
import { AuthorityController } from './register/authority.controller.js';
import { DocumentEvidenceProbe } from './register/authority-evidence.probe.js';
import { AuthorityProfileService } from './register/authority-profile.service.js';
import { AuthorityRegisterCommands } from './register/authority-register.commands.js';
import { AuthorityRegisterReads } from './register/authority-register.read.js';
import { AuthorityRegisterRepository } from './register/authority-register.repository.js';
import { AuthorityRegisterService } from './register/authority-register.service.js';
import { authorityWaiverRegistration } from './register/authority-waiver.registration.js';
import { AuthorityWaiverService } from './register/authority-waiver.service.js';
import { AuthorityWaiverWorkflow } from './register/authority-waiver.workflow.js';
import { HandoverGate, StageGate } from './register/stage-gate.ports.js';
import { RequirementEvidenceProbe } from './requirement-evidence.js';
import { authorityActionRegistration } from './inspections/action-workflow/action.registration.js';
import { ActionRuns } from './inspections/action-workflow/action.runs.js';
import { AuthorityActionWorkflow } from './inspections/action-workflow/action.workflow.js';
import { AuthorityActionService } from './inspections/inspection-action.service.js';
import { AuthorityResultService } from './inspections/inspection-result.service.js';
import { AuthorityTakeOverService } from './inspections/inspection-takeover.service.js';
import { AuthorityVisitService } from './inspections/inspection-visit.service.js';
import { visitAttachments } from './inspections/inspection.attachments.js';
import { AuthorityInspectionController } from './inspections/inspection.controller.js';
import { AuthorityVisitReads } from './inspections/inspection.read.js';
import { AuthorityVisitRepository } from './inspections/inspection.repository.js';
import { RecordGrantService } from '../../platform/grants/index.js';
import { GrantsModule } from '../../platform/grants/grants.module.js';
import { AuthorityChargeController } from './charges/charge.controller.js';
import { AuthorityChargeRepository } from './charges/charge.repository.js';
import { AuthorityChargeService } from './charges/charge.service.js';
import { penaltyNoticeAttachments } from './penalties/penalty.attachments.js';
import { AuthorityPenaltyController } from './penalties/penalty.controller.js';
import { AuthorityPenaltyReads } from './penalties/penalty.read.js';
import { AuthorityPenaltyRepository } from './penalties/penalty.repository.js';
import { AuthorityPenaltyService } from './penalties/penalty.service.js';

/** The rule registry of the authority module. A distinct token: other modules may hold their own. */
export const AUTHORITY_RULE_REGISTRY = Symbol('AUTHORITY_RULE_REGISTRY');

/**
 * Authority approvals: the register of what the emirate asks of a project (`register/`), its stage
 * gates and waivers, and the generator that derives the list from the rule pack.
 *
 * The registry loads the synthetic demo pack outside production and nothing in production: no
 * verified real pack exists yet, so a production project gets no authority rows (coverage `none`)
 * rather than invented ones.
 */
@Module({
  imports: [AttachmentsModule, GrantsModule, IdempotencyModule, MoneyGuardModule, WorkflowModule],
  controllers: [
    AuthorityController,
    AuthorityInspectionController,
    AuthorityPenaltyController,
    AuthorityChargeController,
    CastingWindowController,
  ],
  providers: [
    AuthorityRequirementRepository,
    { provide: RequirementEvidenceProbe, useClass: DocumentEvidenceProbe },
    {
      provide: AUTHORITY_RULE_REGISTRY,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): RuleRegistry =>
        config.deploymentProfile === 'production'
          ? createRuleRegistry({ packs: [], context: 'production' })
          : createRuleRegistry({
              packs: [DEMO_AUTHORITY_PACK, DEMO_CASTING_PACK],
              context: 'non_production',
            }),
    },
    {
      provide: AuthorityRequirementGenerator,
      inject: [
        AUTHORITY_RULE_REGISTRY,
        AuthorityRequirementRepository,
        NumberingService,
        RequirementEvidenceProbe,
        AuditWriter,
        PinoLogger,
      ],
      useFactory: (
        registry: RuleRegistry,
        repository: AuthorityRequirementRepository,
        numbering: NumberingService,
        evidence: RequirementEvidenceProbe,
        audit: AuditWriter,
        logger: PinoLogger,
      ): AuthorityRequirementGenerator => {
        logger.setContext(AuthorityRequirementGenerator.name);
        return new AuthorityRequirementGenerator(
          registry,
          repository,
          numbering,
          evidence,
          audit,
          () => new Date(),
          logger,
        );
      },
    },
    {
      provide: RefreshAuthorityRequirementsJob,
      inject: [Database, AuthorityRequirementGenerator, AuthorityWaiverService],
      useFactory: (
        database: Database,
        generator: AuthorityRequirementGenerator,
        waivers: AuthorityWaiverService,
      ) => new RefreshAuthorityRequirementsJob(database, generator, waivers),
    },
    { provide: AuthorityRegisterRepository, useFactory: () => new AuthorityRegisterRepository() },
    {
      provide: AuthorityRegisterReads,
      inject: [AuthorityRegisterRepository, WorkflowEngineService],
      useFactory: (repository: AuthorityRegisterRepository, engine: WorkflowEngineService) =>
        new AuthorityRegisterReads(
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
      provide: AuthorityProfileService,
      inject: [
        AuthorityRegisterRepository,
        Database,
        RefreshAuthorityRequirementsJob,
        AuditWriter,
        AuthorityRequirementGenerator,
        MoneyGuard,
      ],
      useFactory: (
        repository: AuthorityRegisterRepository,
        database: Database,
        job: RefreshAuthorityRequirementsJob,
        audit: AuditWriter,
        planner: AuthorityRequirementGenerator,
        moneyGuard: MoneyGuard,
      ) =>
        new AuthorityProfileService({
          repository,
          database,
          job,
          audit,
          planner,
          moneyGuard,
          outbox: new Outbox(),
        }),
    },
    {
      provide: AuthorityRegisterService,
      inject: [
        AuthorityRegisterRepository,
        AuthorityRegisterReads,
        MoneyGuard,
        AuditWriter,
        AuthorityWaiverService,
      ],
      useFactory: (
        repository: AuthorityRegisterRepository,
        reads: AuthorityRegisterReads,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
        waivers: AuthorityWaiverService,
      ) =>
        new AuthorityRegisterService({
          repository,
          reads,
          moneyGuard,
          audit,
          waivers,
          clock: systemClock,
        }),
    },
    {
      provide: AuthorityWaiverService,
      inject: [
        AuthorityRegisterRepository,
        AuthorityRegisterReads,
        WorkflowEngineService,
        MoneyGuard,
        AuditWriter,
      ],
      useFactory: (
        repository: AuthorityRegisterRepository,
        reads: AuthorityRegisterReads,
        engine: WorkflowEngineService,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
      ) =>
        new AuthorityWaiverService({
          repository,
          reads,
          engine,
          moneyGuard,
          audit,
          clock: systemClock,
        }),
    },
    {
      provide: AuthorityRegisterCommands,
      inject: [AuthorityRegisterReads, IdempotencyService],
      useFactory: (reads: AuthorityRegisterReads, idempotency: IdempotencyService) =>
        new AuthorityRegisterCommands(reads, idempotency),
    },
    {
      provide: AuthorityWaiverWorkflow,
      inject: [AuthorityRegisterRepository, AuditWriter],
      useFactory: (repository: AuthorityRegisterRepository, audit: AuditWriter) =>
        new AuthorityWaiverWorkflow(repository, new ParticipationRepository(), audit, systemClock),
    },
    { provide: AuthorityVisitRepository, useFactory: () => new AuthorityVisitRepository() },
    {
      provide: AuthorityVisitReads,
      inject: [AuthorityVisitRepository],
      useFactory: (visits: AuthorityVisitRepository) =>
        new AuthorityVisitReads(visits, systemClock),
    },
    {
      provide: ActionRuns,
      inject: [AuthorityVisitRepository, WorkflowEngineService],
      useFactory: (visits: AuthorityVisitRepository, engine: WorkflowEngineService) =>
        new ActionRuns({ visits, engine }),
    },
    {
      provide: AuthorityVisitService,
      inject: [AuthorityVisitRepository, NumberingService, MoneyGuard, AuditWriter],
      useFactory: (
        visits: AuthorityVisitRepository,
        numbering: NumberingService,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
      ) =>
        new AuthorityVisitService({
          visits,
          numbering,
          moneyGuard,
          audit,
          outbox: new Outbox(),
          clock: systemClock,
        }),
    },
    { provide: CastingWindowRepository, useFactory: () => new CastingWindowRepository() },
    {
      provide: CastingWindowService,
      inject: [
        CastingWindowRepository,
        AuthorityRegisterRepository,
        AUTHORITY_RULE_REGISTRY,
        AuditWriter,
      ],
      useFactory: (
        windows: CastingWindowRepository,
        register: AuthorityRegisterRepository,
        registry: RuleRegistry,
        audit: AuditWriter,
      ) => new CastingWindowService({ windows, register, registry, audit, clock: systemClock }),
    },
    {
      provide: AuthorityResultService,
      inject: [
        AuthorityVisitRepository,
        ActionRuns,
        AuthorityWaiverService,
        MoneyGuard,
        AuditWriter,
        CastingWindowService,
      ],
      useFactory: (
        visits: AuthorityVisitRepository,
        runs: ActionRuns,
        waivers: AuthorityWaiverService,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
        castingWindows: CastingWindowService,
      ) =>
        new AuthorityResultService({
          visits,
          runs,
          waivers,
          castingWindows,
          moneyGuard,
          audit,
          clock: systemClock,
        }),
    },
    {
      provide: AuthorityTakeOverService,
      inject: [AuthorityVisitRepository, ActionRuns, AuditWriter],
      useFactory: (visits: AuthorityVisitRepository, runs: ActionRuns, audit: AuditWriter) =>
        new AuthorityTakeOverService({ visits, runs, audit, outbox: new Outbox() }),
    },
    {
      provide: AuthorityActionService,
      inject: [AuthorityVisitRepository, ActionRuns, MoneyGuard],
      useFactory: (visits: AuthorityVisitRepository, runs: ActionRuns, moneyGuard: MoneyGuard) =>
        new AuthorityActionService({ visits, runs, moneyGuard }),
    },
    {
      provide: AuthorityActionWorkflow,
      inject: [AuthorityVisitRepository, AuditWriter],
      useFactory: (visits: AuthorityVisitRepository, audit: AuditWriter) =>
        new AuthorityActionWorkflow(visits, new ParticipationRepository(), audit, systemClock),
    },
    {
      provide: AuthorityChargeService,
      inject: [AuthorityVisitRepository],
      useFactory: (visits: AuthorityVisitRepository) =>
        new AuthorityChargeService({
          charges: new AuthorityChargeRepository(),
          visits,
          audit: new AuditWriter(),
          clock: systemClock,
        }),
    },
    { provide: AuthorityPenaltyRepository, useFactory: () => new AuthorityPenaltyRepository() },
    {
      provide: AuthorityPenaltyReads,
      inject: [AuthorityPenaltyRepository, AuthorityVisitRepository],
      useFactory: (penalties: AuthorityPenaltyRepository, visits: AuthorityVisitRepository) =>
        new AuthorityPenaltyReads(penalties, visits),
    },
    {
      provide: AuthorityPenaltyService,
      inject: [
        AuthorityPenaltyRepository,
        AuthorityVisitRepository,
        NumberingService,
        MoneyGuard,
        AuditWriter,
        RecordGrantService,
      ],
      useFactory: (
        penalties: AuthorityPenaltyRepository,
        visits: AuthorityVisitRepository,
        numbering: NumberingService,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
        grants: RecordGrantService,
      ) =>
        new AuthorityPenaltyService({
          penalties,
          visits,
          numbering,
          moneyGuard,
          audit,
          grants,
          outbox: new Outbox(),
          clock: systemClock,
        }),
    },
    {
      provide: StageGate,
      inject: [AuthorityRegisterReads],
      useFactory: (reads: AuthorityRegisterReads) => new StageGate(reads),
    },
    {
      provide: HandoverGate,
      inject: [StageGate],
      useFactory: (gates: StageGate) => new HandoverGate(gates),
    },
  ],
  exports: [RefreshAuthorityRequirementsJob, StageGate, HandoverGate],
})
export class AuthorityApprovalsModule implements OnModuleInit {
  constructor(
    @Inject(WorkflowRegistry) private readonly workflows: WorkflowRegistry,
    @Inject(AuthorityWaiverWorkflow) private readonly waivers: AuthorityWaiverWorkflow,
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
    @Inject(Database) private readonly database: Database,
    @Inject(AuthorityRegisterRepository) private readonly repository: AuthorityRegisterRepository,
    @Inject(AuthorityActionWorkflow) private readonly actionRuns: AuthorityActionWorkflow,
    @Inject(AuthorityVisitRepository) private readonly visits: AuthorityVisitRepository,
    @Inject(AuthorityPenaltyRepository) private readonly penalties: AuthorityPenaltyRepository,
  ) {}

  onModuleInit(): void {
    this.workflows.register(authorityWaiverRegistration(this.waivers));
    this.attachable.register(authorityAttachments(this.database, this.repository));
    this.workflows.register(authorityActionRegistration(this.actionRuns));
    this.attachable.register(visitAttachments(this.database, this.visits));
    this.attachable.register(penaltyNoticeAttachments(this.database, this.visits, this.penalties));
  }
}
