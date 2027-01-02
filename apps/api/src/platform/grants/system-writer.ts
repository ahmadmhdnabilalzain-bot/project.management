import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { SYSTEM_WRITERS, type SystemWriter } from './grant-roles.js';

/**
 * Says that the rest of this transaction is a system job, so `grt_caller_may_write()` lets it write
 * GRT rows although the party in scope may be suspended or gone (a deemed approval still falls due).
 * It does not widen what the transaction can see. Only the callers listed in
 * `system-writer.architecture.test.ts` may use it; a request handler never does.
 */
export async function markSystemWriter(
  transaction: TenantTransaction,
  writer: SystemWriter,
): Promise<void> {
  if (!SYSTEM_WRITERS.includes(writer)) {
    throw new RangeError('This name is not a system writer.');
  }
  await transaction.execute(sql`select set_config('app.system_writer', ${writer}, true)`);
}

/** `markSystemWriter` for one piece of work only; a failure aborts the transaction with the mark. */
export async function asSystemWriter<T>(
  transaction: TenantTransaction,
  writer: SystemWriter,
  work: () => Promise<T>,
): Promise<T> {
  await markSystemWriter(transaction, writer);
  const result = await work();
  await transaction.execute(sql`select set_config('app.system_writer', '', true)`);
  return result;
}
