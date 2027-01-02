import { Module } from '@nestjs/common';
import { PayRunController } from './pay-run.controller.js';
import { PayRunService } from './pay-run.service.js';

/**
 * The payroll part of the product (design `docs/design/payroll.md`): a company's own pay runs.
 * Registered in `modules/registry.ts`, so that an installation can switch it off.
 */
@Module({
  controllers: [PayRunController],
  providers: [PayRunService],
})
export class PayrollModule {}
