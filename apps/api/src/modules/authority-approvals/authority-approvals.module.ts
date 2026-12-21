import { Module } from '@nestjs/common';
import { createRuleRegistry, DEMO_AUTHORITY_PACK, type RuleRegistry } from '@pm/rules';
import { PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { NumberingService } from '../../platform/numbering/numbering.service.js';
import { AuthorityRequirementGenerator } from './authority-requirement.generator.js';
import { AuthorityRequirementRepository } from './authority-requirement.repository.js';
import { RefreshAuthorityRequirementsJob } from './refresh-requirements.job.js';
import { NoEvidenceRecordedYet, RequirementEvidenceProbe } from './requirement-evidence.js';

/** The rule registry of the authority module. A distinct token: other modules may hold their own. */
export const AUTHORITY_RULE_REGISTRY = Symbol('AUTHORITY_RULE_REGISTRY');

/**
 * Authority approvals, slice AA-1: the generator and its job. No controller yet.
 *
 * The registry loads the synthetic demo pack outside production and nothing in production: no
 * verified real pack exists yet, so a production project gets no authority rows (coverage `none`)
 * rather than invented ones.
 */
@Module({
  providers: [
    AuthorityRequirementRepository,
    { provide: RequirementEvidenceProbe, useClass: NoEvidenceRecordedYet },
    {
      provide: AUTHORITY_RULE_REGISTRY,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): RuleRegistry =>
        config.deploymentProfile === 'production'
          ? createRuleRegistry({ packs: [], context: 'production' })
          : createRuleRegistry({ packs: [DEMO_AUTHORITY_PACK], context: 'non_production' }),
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
      inject: [Database, AuthorityRequirementGenerator],
      useFactory: (database: Database, generator: AuthorityRequirementGenerator) =>
        new RefreshAuthorityRequirementsJob(database, generator),
    },
  ],
  exports: [RefreshAuthorityRequirementsJob],
})
export class AuthorityApprovalsModule {}
