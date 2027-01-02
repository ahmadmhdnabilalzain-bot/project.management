import { Module } from '@nestjs/common';
import type { DecideOptions } from '@pm/policy';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import {
  AUTHZ_OPTIONS,
  STEP_UP_CHECK,
  type StepUpCheck,
  StepUpRequiredError,
} from '../../platform/authz/index.js';
import { KEY_PORT } from '../../platform/crypto/crypto.tokens.js';
import type { KeyPort } from '../../platform/crypto/key-port.js';
import { systemClock } from '../../platform/events/clock.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { MoneyGuard } from '../../platform/money-guard/index.js';
import { NumberingService } from '../../platform/numbering/index.js';
import { ProjectStages } from '../../platform/project-stages/project-stages.js';
import { BidController } from './bidding/bid.controller.js';
import { BidRepository } from './bidding/bid.repository.js';
import { BidSeal } from './bidding/bid-seal.js';
import { BidService } from './bidding/bid.service.js';
import { BiddingController } from './bidding/bidding.controller.js';
import { BiddingRepository } from './bidding/bidding.repository.js';
import { InvitationAnswerService } from './bidding/invitation-answer.service.js';
import { InvitationController } from './invitations/invitation.controller.js';
import { InvitationRepository } from './invitations/invitation.repository.js';
import { InvitationService } from './invitations/invitation.service.js';
import { IssueController } from './issue/issue.controller.js';
import { IssueRepository } from './issue/issue.repository.js';
import { IssueService } from './issue/issue.service.js';
import {
  NoBaselineSets,
  TENDER_BASELINES,
  type TenderBaselines,
} from './issue/tender-baselines.js';
import { ComparisonController } from './comparison/comparison.controller.js';
import { ComparisonRepository } from './comparison/comparison.repository.js';
import { ComparisonService } from './comparison/comparison.service.js';
import { NormalisationController } from './comparison/normalisation.controller.js';
import { NormalisationRepository } from './comparison/normalisation.repository.js';
import { NormalisationService } from './comparison/normalisation.service.js';
import { TechnicalController } from './evaluation/technical.controller.js';
import { TechnicalRepository } from './evaluation/technical.repository.js';
import { TechnicalService } from './evaluation/technical.service.js';
import { OpeningController } from './opening/opening.controller.js';
import { OpeningRepository } from './opening/opening.repository.js';
import { OpeningService } from './opening/opening.service.js';
import { TenderSeal } from './opening/tender-seal.js';
import { PackageController } from './package/package.controller.js';
import { PackageRepository } from './package/package.repository.js';
import { PackageService } from './package/package.service.js';
import { TenderAccess } from './tendering.access.js';
import { TenderCommands } from './tendering.commands.js';
import { TenderController } from './tendering.controller.js';
import { TenderRepository } from './tendering.repository.js';
import { TenderService } from './tendering.service.js';

const NO_STEP_UP: StepUpCheck = {
  require: (_request, level) => Promise.reject(new StepUpRequiredError(level)),
};

/** Tendering (design `docs/design/tender.md`): tender headers of the three kinds (T-1) and the package of a draft. */
@Module({
  imports: [IdempotencyModule],
  controllers: [
    TenderController,
    PackageController,
    InvitationController,
    IssueController,
    BiddingController,
    BidController,
    OpeningController,
    ComparisonController,
    NormalisationController,
    TechnicalController,
  ],
  providers: [
    { provide: BiddingRepository, useFactory: () => new BiddingRepository() },
    {
      provide: BidService,
      inject: [Database, BiddingRepository, KEY_PORT, MoneyGuard, AuditWriter],
      useFactory: (
        database: Database,
        tenders: BiddingRepository,
        keys: KeyPort,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
      ): BidService =>
        new BidService({
          database,
          repository: new BidRepository(),
          tenders,
          seal: new BidSeal(keys),
          moneyGuard,
          audit,
        }),
    },
    {
      provide: InvitationAnswerService,
      inject: [Database, BiddingRepository, AuditWriter],
      useFactory: (database: Database, repository: BiddingRepository, audit: AuditWriter) =>
        new InvitationAnswerService(database, repository, audit),
    },
    { provide: TenderRepository, useFactory: () => new TenderRepository() },
    {
      provide: TenderAccess,
      inject: [TenderRepository, PinoLogger, { token: AUTHZ_OPTIONS, optional: true }],
      useFactory: (repository: TenderRepository, logger: PinoLogger, policy?: DecideOptions) => {
        logger.setContext(TenderAccess.name);
        return new TenderAccess(policy ?? {}, repository, logger);
      },
    },
    {
      provide: TenderService,
      inject: [TenderRepository, TenderAccess, MoneyGuard, AuditWriter, PinoLogger],
      useFactory: (
        repository: TenderRepository,
        access: TenderAccess,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
        logger: PinoLogger,
      ): TenderService => {
        logger.setContext(TenderService.name);
        return new TenderService({
          repository,
          access,
          moneyGuard,
          audit,
          clock: systemClock,
          logger,
        });
      },
    },
    {
      provide: PackageService,
      inject: [TenderService, MoneyGuard],
      useFactory: (tenders: TenderService, moneyGuard: MoneyGuard): PackageService =>
        new PackageService({ tenders, repository: new PackageRepository(), moneyGuard }),
    },
    {
      provide: InvitationService,
      inject: [TenderService, AuditWriter, PinoLogger],
      useFactory: (
        tenders: TenderService,
        audit: AuditWriter,
        logger: PinoLogger,
      ): InvitationService => {
        logger.setContext(InvitationService.name);
        return new InvitationService({
          tenders,
          repository: new InvitationRepository(),
          audit,
          logger,
        });
      },
    },
    {
      provide: ComparisonService,
      inject: [TenderService],
      useFactory: (tenders: TenderService) =>
        new ComparisonService({
          tenders,
          repository: new ComparisonRepository(),
          normalisations: new NormalisationRepository(),
        }),
    },
    {
      provide: TechnicalService,
      inject: [TenderService, AuditWriter],
      useFactory: (tenders: TenderService, audit: AuditWriter) =>
        new TechnicalService({
          tenders,
          comparison: new ComparisonRepository(),
          repository: new TechnicalRepository(),
          audit,
        }),
    },
    {
      provide: NormalisationService,
      inject: [TenderService, AuditWriter],
      useFactory: (tenders: TenderService, audit: AuditWriter) =>
        new NormalisationService({
          tenders,
          comparison: new ComparisonRepository(),
          repository: new NormalisationRepository(),
          audit,
        }),
    },
    {
      provide: OpeningService,
      inject: [
        TenderService,
        AuditWriter,
        KEY_PORT,
        MoneyGuard,
        { token: STEP_UP_CHECK, optional: true },
      ],
      useFactory: (
        tenders: TenderService,
        audit: AuditWriter,
        keys: KeyPort,
        moneyGuard: MoneyGuard,
        stepUp?: StepUpCheck,
      ) => {
        const repository = new OpeningRepository();
        return new OpeningService({
          tenders,
          repository,
          // Wired only with browser sessions: without them every confirmation asks for a sign-in.
          stepUp: stepUp ?? NO_STEP_UP,
          audit,
          tenderSeal: new TenderSeal({ repository, seal: new BidSeal(keys), audit }),
          moneyGuard,
        });
      },
    },
    { provide: TENDER_BASELINES, useFactory: () => new NoBaselineSets() },
    {
      provide: IssueService,
      inject: [TenderService, TENDER_BASELINES, NumberingService, ProjectStages],
      useFactory: (
        tenders: TenderService,
        baselines: TenderBaselines,
        numbering: NumberingService,
        stages: ProjectStages,
      ): IssueService =>
        new IssueService({
          tenders,
          repository: new IssueRepository(),
          baselines,
          numbering,
          stages,
        }),
    },
    {
      provide: TenderCommands,
      inject: [TenderService, IdempotencyService],
      useFactory: (service: TenderService, idempotency: IdempotencyService): TenderCommands =>
        new TenderCommands(service, idempotency),
    },
  ],
})
export class TenderingModule {}
