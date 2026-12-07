import { Module } from '@nestjs/common';
import { IdempotencyPurgeService } from './idempotency-purge.js';
import { IdempotencyService } from './idempotency.service.js';

/**
 * The one idempotency store every module uses (leader ruling R6). Import it,
 * never copy it. `Database` comes from the global `DatabaseModule`.
 */
@Module({
  providers: [IdempotencyService, IdempotencyPurgeService],
  exports: [IdempotencyService, IdempotencyPurgeService],
})
export class IdempotencyModule {}
