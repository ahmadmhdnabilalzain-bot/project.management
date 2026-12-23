import { Inject, Injectable, Optional } from '@nestjs/common';
import { InjectPinoLogger } from 'nestjs-pino';
import { Database } from '../database/database.js';
import type { EventLogger } from '../events/observability/ports.js';
import { IDEMPOTENCY_STORE } from './idempotency.options.js';
import { type IdempotencyStore, PostgresIdempotencyStore } from './idempotency.store.js';

const DEFAULT_BATCH_SIZE = 1_000;
const MAX_BATCHES = 10_000;

/**
 * Deletes expired idempotency keys, one tenant at a time (row-level security
 * is the tenant boundary, so the runtime role can only ever see its own
 * tenant's rows). `idempotency-purge.job.ts` runs it; deleting only trims
 * storage, because an expired row is already treated as new by `claim`.
 * Batches keep each transaction short.
 */
@Injectable()
export class IdempotencyPurgeService {
  constructor(
    @Inject(Database) private readonly database: Pick<Database, 'withTenant'>,
    @InjectPinoLogger(IdempotencyPurgeService.name)
    private readonly logger: Pick<EventLogger, 'info'>,
    @Optional()
    @Inject(IDEMPOTENCY_STORE)
    private readonly store: IdempotencyStore = new PostgresIdempotencyStore(),
  ) {}

  /** Returns how many rows were deleted for the tenant. Stops between batches on `signal`. */
  async purgeTenant(
    tenantId: string,
    batchSize: number = DEFAULT_BATCH_SIZE,
    signal?: AbortSignal,
  ): Promise<number> {
    let total = 0;
    for (let batch = 0; batch < MAX_BATCHES && signal?.aborted !== true; batch += 1) {
      const deleted = await this.database.withTenant(tenantId, (tx) =>
        this.store.purgeExpired(tx, batchSize),
      );
      total += deleted;
      if (deleted < batchSize) {
        break;
      }
    }
    this.logger.info({ tenantId, deleted: total }, 'Expired idempotency keys purged');
    return total;
  }
}
