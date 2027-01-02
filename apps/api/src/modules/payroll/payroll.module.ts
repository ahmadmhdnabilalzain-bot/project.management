import { Module } from '@nestjs/common';
import { createRuleRegistry, FEDERAL_LABOUR_PACK, type RuleRegistry } from '@pm/rules';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { PayCalculationService } from './pay-calculation.service.js';
import { PayProfileController } from './pay-profile.controller.js';
import { PayProfileService } from './pay-profile.service.js';
import { PAY_RULE_REGISTRY } from './pay-rules.js';
import { PayRunController } from './pay-run.controller.js';
import { PayRunService } from './pay-run.service.js';

/**
 * The payroll part of the product (design `docs/design/payroll.md`): a company's own pay terms and
 * pay runs. Registered in `modules/registry.ts`, so that an installation can switch it off.
 */
@Module({
  controllers: [PayRunController, PayProfileController],
  providers: [
    PayRunService,
    PayProfileService,
    PayCalculationService,
    {
      provide: PAY_RULE_REGISTRY,
      inject: [APP_CONFIG],
      // Production refuses the pack until a professional has checked its sources.
      useFactory: (config: AppConfig): RuleRegistry =>
        createRuleRegistry({
          packs: [FEDERAL_LABOUR_PACK],
          context: config.deploymentProfile === 'production' ? 'production' : 'non_production',
        }),
    },
  ],
})
export class PayrollModule {}
