import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { STEP_UP_CHECK, type StepUpCheck } from '../../platform/authz/step-up.js';
import { ColumnEncryption } from '../../platform/crypto/column-encryption.js';
import { KEY_PORT } from '../../platform/crypto/crypto.tokens.js';
import type { KeyPort } from '../../platform/crypto/key-port.js';
import { PersonDataKeys } from '../../platform/crypto/person-data-keys.js';
import { Database } from '../../platform/database/database.js';
import { systemClock } from '../../platform/events/clock.js';
import { Outbox } from '../../platform/events/outbox.js';
import { ParticipationRepository } from '../auth-session/index.js';
import { type SignerDirectory, type StepUpPort, UNWIRED_STEP_UP } from './ports.js';
import { ChallengeService } from './services/challenge.service.js';
import { CommitService } from './services/commit.service.js';
import { DecisionSigning } from './services/decision-signing.js';
import { SignableRecords } from './services/signable-records.js';
import { SignatureHistory } from './services/signature-history.js';
import { SignatureRevocations } from './services/signature-revocations.js';
import { SignatureKeys } from './signature-keys.js';
import { ParticipantSigners } from './signer-directory.js';
import { SIGNER_DIRECTORY, SIGNING_STEP_UP } from './signature.tokens.js';

const LOG_CONTEXT = 'Signatures';

/**
 * What signing needs, without any route: the decision route of the engine and the challenge route
 * both use it. A record module injects `SignableRecords` and registers its port in `onModuleInit`.
 */
@Module({
  providers: [
    { provide: SignableRecords, useFactory: () => new SignableRecords() },
    {
      provide: SIGNER_DIRECTORY,
      useFactory: () => new ParticipantSigners(new ParticipationRepository()),
    },
    {
      // Wired only with browser sessions: without them every signature asks for a sign-in.
      provide: SIGNING_STEP_UP,
      inject: [{ token: STEP_UP_CHECK, optional: true }],
      useFactory: (stepUp?: StepUpCheck) => stepUp ?? UNWIRED_STEP_UP,
    },
    {
      provide: SignatureKeys,
      inject: [Database, KEY_PORT, AuditWriter, PinoLogger],
      useFactory: (
        database: Database,
        keyPort: KeyPort,
        audit: AuditWriter,
        logger: PinoLogger,
      ) => {
        logger.setContext(LOG_CONTEXT);
        return new SignatureKeys({ database, keyPort, audit, now: () => new Date(), logger });
      },
    },
    {
      provide: ChallengeService,
      inject: [SignableRecords, AuditWriter, PinoLogger],
      useFactory: (records: SignableRecords, audit: AuditWriter, logger: PinoLogger) => {
        logger.setContext(LOG_CONTEXT);
        return new ChallengeService({ records, audit, logger });
      },
    },
    {
      provide: CommitService,
      inject: [
        SignableRecords,
        SIGNER_DIRECTORY,
        SignatureKeys,
        KEY_PORT,
        PersonDataKeys,
        ColumnEncryption,
        AuditWriter,
        PinoLogger,
      ],
      useFactory: (
        records: SignableRecords,
        signers: SignerDirectory,
        sealKeys: SignatureKeys,
        sealer: KeyPort,
        personKeys: PersonDataKeys,
        columns: ColumnEncryption,
        audit: AuditWriter,
        logger: PinoLogger,
      ) => {
        logger.setContext(LOG_CONTEXT);
        return new CommitService({
          records,
          signers,
          sealKeys,
          sealer,
          personKeys,
          columns,
          audit,
          logger,
        });
      },
    },
    {
      provide: SignatureRevocations,
      inject: [Database, SignableRecords, SignatureKeys, KEY_PORT, AuditWriter, SIGNING_STEP_UP],
      useFactory: (
        database: Database,
        records: SignableRecords,
        sealKeys: SignatureKeys,
        sealer: KeyPort,
        audit: AuditWriter,
        stepUp: StepUpPort,
      ) =>
        new SignatureRevocations({
          stepUp,
          participations: new ParticipationRepository(),
          database,
          records,
          sealKeys,
          sealer,
          audit,
          outbox: new Outbox({ clock: systemClock }),
        }),
    },
    {
      provide: SignatureHistory,
      inject: [SignableRecords, PersonDataKeys, PinoLogger],
      useFactory: (records: SignableRecords, personKeys: PersonDataKeys, logger: PinoLogger) => {
        logger.setContext(LOG_CONTEXT);
        return new SignatureHistory({
          records,
          personKeys,
          people: new ParticipationRepository(),
          logger,
        });
      },
    },
    {
      provide: DecisionSigning,
      inject: [CommitService, SIGNING_STEP_UP, SignatureKeys],
      useFactory: (commits: CommitService, stepUp: StepUpCheck, sealKeys: SignatureKeys) =>
        new DecisionSigning({ commits, stepUp, sealKeys }),
    },
  ],
  exports: [
    SignableRecords,
    SIGNER_DIRECTORY,
    ChallengeService,
    DecisionSigning,
    SignatureHistory,
    SignatureRevocations,
  ],
})
export class SigningModule {}
