import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';

/**
 * The tick's bookkeeping on a timer that did not fire. It never touches `row_version`: the engine
 * owns that, and these writes apply only to a row still in the status they expect.
 */

export const MAX_TIMER_ATTEMPTS = 8;
const FIRST_DELAY_SECONDS = 60;
const LONGEST_DELAY_SECONDS = 3600;

export interface FailedAttempt {
  readonly attempts: number;
  readonly parked: boolean;
}

/** Counts a failure and delays the next try, doubling each time; at the limit the timer is parked. Null when the timer is no longer pending. */
export async function recordTimerFailure(
  tx: TenantTransaction,
  timerId: string,
  errorCode: string,
): Promise<FailedAttempt | null> {
  const result = await tx.execute<{ attempts: number; status: string }>(sql`
    update workflow_timer
       set attempts = attempts + 1,
           last_error_code = ${errorCode},
           next_attempt_at = now() + make_interval(secs =>
             least(${FIRST_DELAY_SECONDS}::numeric * power(2, attempts), ${LONGEST_DELAY_SECONDS}::numeric)::double precision),
           status = case when attempts + 1 >= ${MAX_TIMER_ATTEMPTS}::int then 'failed' else 'pending' end
     where id = ${timerId} and status = 'pending'
     returning attempts, status
  `);
  const row = result.rows[0];
  return row === undefined
    ? null
    : { attempts: row.attempts, parked: row.status === 'failed' };
}

/** Puts a parked timer back in the tick's queue with a fresh count. False when it is not parked. */
export async function retryParkedTimer(tx: TenantTransaction, timerId: string): Promise<boolean> {
  const result = await tx.execute(sql`
    update workflow_timer
       set status = 'pending', attempts = 0, next_attempt_at = null, last_error_code = null
     where id = ${timerId} and status = 'failed'
     returning id
  `);
  return result.rows.length > 0;
}
