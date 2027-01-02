import { Module } from '@nestjs/common';
import { BytesScan } from '../attachments/scan/bytes-scan.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { StampController } from './stamps/stamp.controller.js';
import { StampRepository } from './stamps/stamp.repository.js';
import { StampService } from './stamps/stamp.service.js';
import { systemClock } from '../../platform/events/clock.js';
import { PinoLogger } from 'nestjs-pino';
import { PersonDataKeys } from '../../platform/crypto/person-data-keys.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { Database } from '../../platform/database/database.js';
import { StepDecisionService } from '../platform/workflow/step-decision.service.js';
import { WorkflowEngineService } from '../platform/workflow/workflow-engine.service.js';
import { WorkflowModule } from '../platform/workflow/workflow.module.js';
import type { SignerDirectory } from './ports.js';
import { ChallengeService } from './services/challenge.service.js';
import { DecisionSigning } from './services/decision-signing.js';
import { SignableRecords } from './services/signable-records.js';
import { SignatureChecks } from './services/signature-checks.js';
import { StepChallengeCommands } from './services/step-challenge.commands.js';
import { SignatureCheckController } from './signature-check.controller.js';
import { SignatureChallengeController } from './signature-challenge.controller.js';
import { SIGNER_DIRECTORY } from './signature.tokens.js';
import { SigningModule } from './signing.module.js';

/**
 * The routes of signing and of checking a signature. A step is signed on the engine's decision
 * route (RULINGS §25).
 */
@Module({
  imports: [AttachmentsModule, IdempotencyModule, SigningModule, WorkflowModule],
  controllers: [SignatureChallengeController, SignatureCheckController, StampController],
  providers: [
    {
      provide: SignatureChecks,
      inject: [Database, SignableRecords, PersonDataKeys, AuditWriter, PinoLogger],
      useFactory: (
        database: Database,
        records: SignableRecords,
        personKeys: PersonDataKeys,
        audit: AuditWriter,
        logger: PinoLogger,
      ) => {
        logger.setContext('Signatures');
        return new SignatureChecks({ database, records, personKeys, audit, logger });
      },
    },
    {
      provide: StampService,
      inject: [Database, AuditWriter, BytesScan],
      useFactory: (database: Database, audit: AuditWriter, scanner: BytesScan) =>
        new StampService({
          database,
          audit,
          scanner,
          repository: new StampRepository(),
          clock: systemClock,
        }),
    },
    {
      provide: StepChallengeCommands,
      inject: [
        Database,
        StepDecisionService,
        ChallengeService,
        DecisionSigning,
        SIGNER_DIRECTORY,
        WorkflowEngineService,
        AuditWriter,
      ],
      useFactory: (
        database: Database,
        decisions: StepDecisionService,
        challenges: ChallengeService,
        signing: DecisionSigning,
        signers: SignerDirectory,
        engine: WorkflowEngineService,
        audit: AuditWriter,
      ) =>
        new StepChallengeCommands({
          database,
          decisions,
          challenges,
          signing,
          signers,
          engine,
          audit,
        }),
    },
  ],
})
export class SignaturesModule {}
