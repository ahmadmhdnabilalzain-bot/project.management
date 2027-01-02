import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import type { DecideOptions } from '@pm/policy';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { AUTHZ_OPTIONS } from '../../platform/authz/index.js';
import { systemClock } from '../../platform/events/clock.js';
import { Outbox } from '../../platform/events/outbox.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { MoneyGuard } from '../../platform/money-guard/index.js';
import { NumberingService } from '../../platform/numbering/index.js';
import { ParticipationRepository } from '../auth-session/index.js';
import { ContractRecords } from '../contracts/index.js';
import {
  WorkflowEngineService,
  WorkflowModule,
  WorkflowRegistry,
} from '../platform/workflow/index.js';
import { EotController } from './eot/eot.controller.js';
import { EotReads } from './eot/eot.reads.js';
import { EotRecords } from './eot/eot.records.js';
import { EotService } from './eot/eot.service.js';
import { claimAcceptance } from './eot/eot.acceptance.js';
import { eotRegistration } from './eot/eot.registration.js';
import { EotRounds } from './eot/eot.rounds.js';
import { EotWorkflow } from './eot/eot.workflow.js';
import { DeviationCostController } from './deviation/deviation-cost.controller.js';
import { DeviationCostService } from './deviation/deviation-cost.service.js';
import { DeviationController } from './deviation/deviation.controller.js';
import { DeviationService } from './deviation/deviation.service.js';
import { deviationRegistration } from './deviation/deviation.registration.js';
import { DeviationAssessmentService } from './deviation/deviation-assessment.service.js';
import { DeviationWorkflow } from './deviation/deviation.workflow.js';
import { SubcontractVariationController } from './subcontract/subcontract.controller.js';
import { subcontractVariationRegistration } from './subcontract/subcontract.registration.js';
import { SubcontractRounds } from './subcontract/subcontract.rounds.js';
import { SubcontractVariationService } from './subcontract/subcontract.service.js';
import { SubcontractVariationWorkflow } from './subcontract/subcontract.workflow.js';
import { engineRecordSigning } from '../signatures/services/engine-record-signing.js';
import { SignableRecords } from '../signatures/services/signable-records.js';
import { SigningModule } from '../signatures/signing.module.js';
import { variationRegistration } from './approval/variation.registration.js';
import { VariationReviewers } from './approval/variation.reviewers.js';
import { VariationRounds } from './approval/variation.rounds.js';
import { VariationWorkflow } from './approval/variation.workflow.js';
import { VariationMoneyController } from './variation-money.controller.js';
import { VariationMoneyService } from './variation-money.service.js';
import { VariationPriceStore } from './variation-price.store.js';
import { VariationCommands } from './variation.commands.js';
import { VariationController } from './variation.controller.js';
import { allows, VariationDecisions } from './variation.decisions.js';
import { VariationReads } from './variation.reads.js';
import { VariationRecords } from './variation.records.js';
import { VariationService } from './variation.service.js';
import { deviationSigningSource } from './deviation/deviation.signing.js';
import { variationSigningSource } from './variation.signing.js';

/** Variations of a main contract (design `docs/design/variations-and-deviations.md`). */
@Module({
  imports: [IdempotencyModule, SigningModule, WorkflowModule],
  controllers: [
    VariationController,
    VariationMoneyController,
    DeviationController,
    DeviationCostController,
    EotController,
    SubcontractVariationController,
  ],
  providers: [
    VariationPriceStore,
    {
      provide: EotRecords,
      inject: [AuditWriter],
      useFactory: (audit: AuditWriter) => new EotRecords(audit, new Outbox({ clock: systemClock })),
    },
    // The claim's own decisions: the same rules, logged under its own record type.
    {
      provide: EotReads,
      inject: [PinoLogger, { token: AUTHZ_OPTIONS, optional: true }],
      useFactory: (logger: PinoLogger, policy?: DecideOptions) =>
        new EotReads(new VariationDecisions(policy ?? {}, logger, 'eot_claim')),
    },
    {
      provide: EotRounds,
      inject: [WorkflowEngineService],
      useFactory: (engine: WorkflowEngineService) => new EotRounds(engine),
    },
    {
      provide: EotWorkflow,
      inject: [VariationReviewers, EotRecords, ContractRecords, MoneyGuard],
      useFactory: (
        reviewers: VariationReviewers,
        claims: EotRecords,
        contracts: ContractRecords,
        moneyGuard: MoneyGuard,
      ) =>
        new EotWorkflow(
          reviewers,
          claims,
          claimAcceptance(new ParticipationRepository(), { moneyGuard, records: contracts }),
          systemClock,
        ),
    },
    {
      provide: EotService,
      inject: [
        EotRounds,
        EotRecords,
        NumberingService,
        MoneyGuard,
        PinoLogger,
        { token: AUTHZ_OPTIONS, optional: true },
      ],
      useFactory: (
        rounds: EotRounds,
        records: EotRecords,
        numbering: NumberingService,
        moneyGuard: MoneyGuard,
        logger: PinoLogger,
        policy?: DecideOptions,
      ) =>
        new EotService({
          decisions: new VariationDecisions(policy ?? {}, logger, 'eot_claim'),
          records,
          numbering,
          moneyGuard,
          rounds,
          clock: systemClock,
        }),
    },
    // The ledger's audit entry and event, as the register writes them.
    {
      provide: ContractRecords,
      inject: [AuditWriter],
      useFactory: (audit: AuditWriter) =>
        new ContractRecords(audit, new Outbox({ clock: systemClock })),
    },
    {
      provide: VariationRecords,
      inject: [AuditWriter],
      useFactory: (audit: AuditWriter) =>
        new VariationRecords(audit, new Outbox({ clock: systemClock })),
    },
    {
      provide: VariationDecisions,
      inject: [PinoLogger, { token: AUTHZ_OPTIONS, optional: true }],
      useFactory: (logger: PinoLogger, policy?: DecideOptions) => {
        logger.setContext(VariationDecisions.name);
        return new VariationDecisions(policy ?? {}, logger);
      },
    },
    {
      provide: VariationReviewers,
      inject: [VariationDecisions],
      useFactory: (decisions: VariationDecisions) =>
        new VariationReviewers(new ParticipationRepository(), (person, permission) =>
          allows(decisions.policy, person, permission),
        ),
    },
    {
      provide: VariationWorkflow,
      inject: [VariationReviewers, VariationRecords],
      useFactory: (reviewers: VariationReviewers, records: VariationRecords) =>
        new VariationWorkflow(reviewers, records, systemClock),
    },
    {
      provide: VariationRounds,
      inject: [WorkflowEngineService, VariationReviewers],
      useFactory: (engine: WorkflowEngineService, reviewers: VariationReviewers) =>
        new VariationRounds(engine, reviewers),
    },
    {
      provide: VariationService,
      inject: [
        VariationDecisions,
        VariationRecords,
        VariationPriceStore,
        NumberingService,
        MoneyGuard,
        VariationRounds,
      ],
      useFactory: (
        decisions: VariationDecisions,
        records: VariationRecords,
        prices: VariationPriceStore,
        numbering: NumberingService,
        moneyGuard: MoneyGuard,
        rounds: VariationRounds,
      ) =>
        new VariationService({
          decisions,
          records,
          prices,
          numbering,
          moneyGuard,
          rounds,
          clock: systemClock,
        }),
    },
    {
      provide: VariationMoneyService,
      inject: [VariationDecisions, VariationRecords, VariationPriceStore],
      useFactory: (
        decisions: VariationDecisions,
        records: VariationRecords,
        prices: VariationPriceStore,
      ) => new VariationMoneyService({ decisions, records, prices }),
    },
    {
      provide: DeviationService,
      inject: [VariationDecisions, VariationRecords, MoneyGuard, WorkflowEngineService],
      useFactory: (
        decisions: VariationDecisions,
        records: VariationRecords,
        moneyGuard: MoneyGuard,
        engine: WorkflowEngineService,
      ) => new DeviationService({ decisions, records, moneyGuard, engine }),
    },
    {
      provide: DeviationAssessmentService,
      inject: [
        DeviationService,
        VariationRecords,
        MoneyGuard,
        NumberingService,
        WorkflowEngineService,
      ],
      useFactory: (
        register: DeviationService,
        records: VariationRecords,
        moneyGuard: MoneyGuard,
        numbering: NumberingService,
        engine: WorkflowEngineService,
      ) => new DeviationAssessmentService({ register, records, moneyGuard, numbering, engine }),
    },
    {
      provide: DeviationWorkflow,
      inject: [VariationReviewers, VariationRecords],
      useFactory: (reviewers: VariationReviewers, records: VariationRecords) =>
        new DeviationWorkflow(reviewers, records, systemClock),
    },
    {
      provide: DeviationCostService,
      inject: [VariationDecisions, VariationRecords, DeviationAssessmentService],
      useFactory: (
        decisions: VariationDecisions,
        records: VariationRecords,
        assessment: DeviationAssessmentService,
      ) => new DeviationCostService({ decisions, records, assessment }),
    },
    {
      provide: SubcontractVariationService,
      inject: [VariationDecisions, VariationRecords, NumberingService, WorkflowEngineService],
      useFactory: (
        decisions: VariationDecisions,
        records: VariationRecords,
        numbering: NumberingService,
        engine: WorkflowEngineService,
      ) =>
        new SubcontractVariationService({
          decisions,
          records,
          numbering,
          rounds: new SubcontractRounds(engine),
        }),
    },
    {
      provide: SubcontractVariationWorkflow,
      inject: [VariationReviewers, VariationRecords],
      useFactory: (reviewers: VariationReviewers, records: VariationRecords) =>
        new SubcontractVariationWorkflow(reviewers, records),
    },
    {
      provide: VariationReads,
      inject: [VariationDecisions],
      useFactory: (decisions: VariationDecisions) => new VariationReads(decisions),
    },
    {
      provide: VariationCommands,
      inject: [IdempotencyService, VariationDecisions],
      useFactory: (idempotency: IdempotencyService, decisions: VariationDecisions) =>
        new VariationCommands(idempotency, decisions),
    },
  ],
})
export class VariationsModule implements OnModuleInit {
  constructor(
    @Inject(WorkflowRegistry) private readonly workflows: WorkflowRegistry,
    @Inject(SubcontractVariationWorkflow)
    private readonly subcontractVariations: SubcontractVariationWorkflow,
    @Inject(VariationWorkflow) private readonly variations: VariationWorkflow,
    @Inject(DeviationWorkflow) private readonly deviations: DeviationWorkflow,
    @Inject(EotWorkflow) private readonly claims: EotWorkflow,
    @Inject(SignableRecords) private readonly signable: SignableRecords,
    @Inject(VariationPriceStore) private readonly prices: VariationPriceStore,
  ) {}

  onModuleInit(): void {
    this.workflows.register(variationRegistration(this.variations));
    this.workflows.register(subcontractVariationRegistration(this.subcontractVariations));
    this.workflows.register(deviationRegistration(this.deviations));
    this.workflows.register(eotRegistration(this.claims));
    this.signable.register(engineRecordSigning(variationSigningSource(this.prices)));
    this.signable.register(engineRecordSigning(deviationSigningSource()));
  }
}
