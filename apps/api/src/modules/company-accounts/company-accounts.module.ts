import { Module } from '@nestjs/common';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { AccountService } from './account.service.js';
import { BooksController } from './books.controller.js';
import { BooksService } from './books.service.js';

/**
 * Company accounts (design `docs/design/company-accounts.md`): each company's own books.
 * Registered in `modules/registry.ts`.
 */
@Module({
  imports: [IdempotencyModule],
  controllers: [BooksController],
  providers: [BooksService, AccountService],
})
export class CompanyAccountsModule {}
