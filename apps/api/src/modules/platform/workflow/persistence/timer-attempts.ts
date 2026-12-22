import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { TimerErrorCode } from './timer-error-codes.js';

/**
 * The tick's bookkeeping on a timer that did not fire, in `workflow_timer_attempt`. Row security
 * lets only the timer's own scope write it, whether or not that scope can still see the timer.
 */

export const MAX_TIMER_ATTEMPTS = 8;
const FIRST_DELAY_SECONDS = 60;
const LONGEST_DELAY_SECONDS = 3600;

export interface FailedAttempt {
  readonly attempts: number;
  readonly parked: boolean;
}

/** False once the timer is known to have fired or been cancelled. A hidden timer counts as waiting. */
const stillWaiting = (timerId: string) =>
  sql`not exists (select 1 from workflow_timer_all where id = ${timerId} and status <> 'pending')`;

/** Counts a failure and delays the next try, doubling each time; at the limit the timer is parked. Null when there is nothing left to count. */
export async function recordTimerFailure(
  tx: TenantTransaction,
  timerId: string,
  errorCode: TimerErrorCode,
): Promise<FailedAttempt | null> {
  const result = await tx.execute<{ attempts: number; parked: boolean }>(sql`
    update workflow_timer_attempt
       set attempts = attempts + 1,
           last_error_code = ${errorCode},
           next_attempt_at = now() + make_interval(secs =>
             least(${FIRST_DELAY_SECONDS}::numeric * power(2, attempts), ${LONGEST_DELAY_SECONDS}::numeric)::double precision),
           parked_at = case when attempts + 1 >= ${MAX_TIMER_ATTEMPTS}::int then now() end
     where timer_id = ${timerId} and parked_at is null and ${stillWaiting(timerId)}
     returning attempts, parked_at is not null as parked
  `);
  return result.rows[0] ?? null;
}

/** Puts a parked timer back in the tick's queue with a fresh count. False when it is not parked. */
export async function retryParkedTimer(tx: TenantTransaction, timerId: string): Promise<boolean> {
  const result = await tx.execute(sql`
    update workflow_timer_attempt
       set attempts = 0, next_attempt_at = null, parked_at = null, last_error_code = null
     where timer_id = ${timerId} and parked_at is not null and ${stillWaiting(timerId)}
     returning timer_id
  `);
  return result.rows.length > 0;
}
