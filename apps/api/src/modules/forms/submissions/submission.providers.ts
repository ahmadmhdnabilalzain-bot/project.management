import type { Provider } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { Database } from '../../../platform/database/database.js';
import { type Clock, systemClock } from '../../../platform/events/clock.js';
import { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import { IdempotencyService } from '../../../platform/idempotency/index.js';
import { MoneyGuard } from '../../../platform/money-guard/index.js';
import { NumberingService } from '../../../platform/numbering/numbering.service.js';
import type { SignerDirectory } from '../../signatures/ports.js';
import { ChallengeService } from '../../signatures/services/challenge.service.js';
import { DecisionSigning } from '../../signatures/services/decision-signing.js';
import { SIGNER_DIRECTORY } from '../../signatures/signature.tokens.js';
import { FormTemplateRepository } from '../form-template.repository.js';
import { SubmissionCommands } from './submission.commands.js';
import { SubmissionCorrections } from './submission.corrections.js';
import { SubmissionContent } from './submission.content.js';
import { SubmissionRepository } from './submission.repository.js';
import { SubmissionService } from './submission.service.js';
import { SubmissionSubmitService } from './submission.submit.js';

const clock: Clock = systemClock;

/** The wiring of the filled-in forms, apart from the templates'. */
export const submissionProviders: Provider[] = [
  { provide: SubmissionRepository, useFactory: () => new SubmissionRepository() },
  {
    provide: SubmissionContent,
    inject: [SubmissionRepository, MoneyGuard],
    useFactory: (repository: SubmissionRepository, moneyGuard: MoneyGuard) =>
      new SubmissionContent(repository, moneyGuard),
  },
  {
    provide: SubmissionService,
    inject: [
      Database,
      SubmissionRepository,
      FormTemplateRepository,
      SubmissionContent,
      NumberingService,
      RecordGrantService,
      AuditWriter,
      PinoLogger,
    ],
    useFactory: (
      database: Database,
      repository: SubmissionRepository,
      templates: FormTemplateRepository,
      content: SubmissionContent,
      numbering: NumberingService,
      grants: RecordGrantService,
      audit: AuditWriter,
      logger: PinoLogger,
    ) => {
      logger.setContext(SubmissionService.name);
      return new SubmissionService({
        database,
        repository,
        templates,
        content,
        numbering,
        grants,
        audit,
        clock,
        logger,
      });
    },
  },
  {
    provide: SubmissionSubmitService,
    inject: [
      Database,
      SubmissionService,
      SubmissionContent,
      ChallengeService,
      DecisionSigning,
      SIGNER_DIRECTORY,
      RecordGrantService,
      AuditWriter,
      PinoLogger,
    ],
    useFactory: (
      database: Database,
      submissions: SubmissionService,
      content: SubmissionContent,
      challenges: ChallengeService,
      signing: DecisionSigning,
      signers: SignerDirectory,
      grants: RecordGrantService,
      audit: AuditWriter,
      logger: PinoLogger,
    ) => {
      logger.setContext(SubmissionSubmitService.name);
      return new SubmissionSubmitService({
        database,
        submissions,
        content,
        challenges,
        signing,
        signers,
        grants,
        audit,
        clock,
        logger,
      });
    },
  },
  {
    provide: SubmissionCorrections,
    inject: [SubmissionService, SubmissionRepository, SubmissionContent, PinoLogger],
    useFactory: (
      submissions: SubmissionService,
      repository: SubmissionRepository,
      content: SubmissionContent,
      logger: PinoLogger,
    ) => {
      logger.setContext(SubmissionCorrections.name);
      return new SubmissionCorrections({ submissions, repository, content, clock, logger });
    },
  },
  {
    provide: SubmissionCommands,
    inject: [IdempotencyService, SubmissionService],
    useFactory: (idempotency: IdempotencyService, submissions: SubmissionService) =>
      new SubmissionCommands(idempotency, submissions),
  },
];
