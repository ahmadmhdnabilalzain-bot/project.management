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
import {
  WorkflowEngineService,
  WorkflowModule,
  WorkflowRegistry,
} from '../platform/workflow/index.js';
import { EotController } from './eot/eot.controller.js';
import { EotReads } from './eot/eot.reads.js';
import { EotRecords } from './eot/eot.records.js';
import { EotService } from './eot/eot.service.js';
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

/** Variations of a main contract (design `docs/design/variations-and-deviations.md`). */
@Module({
  imports: [IdempotencyModule, WorkflowModule],
  controllers: [VariationController, VariationMoneyController, EotController],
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
      provide: EotService,
      inject: [
        EotRecords,
        NumberingService,
        MoneyGuard,
        PinoLogger,
        { token: AUTHZ_OPTIONS, optional: true },
      ],
      useFactory: (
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
          clock: systemClock,
        }),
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
    @Inject(VariationWorkflow) private readonly variations: VariationWorkflow,
  ) {}

  onModuleInit(): void {
    this.workflows.register(variationRegistration(this.variations));
  }
}
