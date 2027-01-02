import { Module } from '@nestjs/common';

/**
 * The payroll part of the product, named in the module registry so that an installation can switch
 * it off. It serves nothing yet: the slice that adds the routes provides `PayRunStore` here.
 */
@Module({})
export class PayrollModule {}
