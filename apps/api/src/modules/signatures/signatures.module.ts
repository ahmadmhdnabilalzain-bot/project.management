import { Module } from '@nestjs/common';
import { Database } from '../../platform/database/database.js';
import { MoneyGuard } from '../../platform/money-guard/money-guard.service.js';
import { StepDecisionService } from '../platform/workflow/step-decision.service.js';
import { WorkflowModule } from '../platform/workflow/workflow.module.js';
import type { SignerDirectory } from './ports.js';
import { ChallengeService } from './services/challenge.service.js';
import { DecisionSigning } from './services/decision-signing.js';
import { StepChallengeCommands } from './services/step-challenge.commands.js';
import { SignatureChallengeController } from './signature-challenge.controller.js';
import { SIGNER_DIRECTORY } from './signature.tokens.js';
import { SigningModule } from './signing.module.js';

/** The routes of signing. A step is signed on the engine's decision route (RULINGS §25). */
@Module({
  imports: [SigningModule, WorkflowModule],
  controllers: [SignatureChallengeController],
  providers: [
    {
      provide: StepChallengeCommands,
      inject: [
        Database,
        StepDecisionService,
        ChallengeService,
        DecisionSigning,
        SIGNER_DIRECTORY,
        MoneyGuard,
      ],
      useFactory: (
        database: Database,
        decisions: StepDecisionService,
        challenges: ChallengeService,
        signing: DecisionSigning,
        signers: SignerDirectory,
        moneyGuard: MoneyGuard,
      ) =>
        new StepChallengeCommands({
          database,
          decisions,
          challenges,
          signing,
          signers,
          moneyGuard,
        }),
    },
  ],
})
export class SignaturesModule {}
