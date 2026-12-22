import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { TimerErrorCode } from './timer-error-codes.js';

/**
 * The tick's bookkeeping on a timer that did not fire, in `workflow_timer_attempt`. Row security
 * lets only the timer's own scope write it, whether or not that scope can still see the timer. The
 * scope names the failure; the trigger `workflow_timer_attempt_count` counts, delays and parks.
 */

/**
 * After this many tries a timer is parked, or, when its scope cannot see the instance, alerted as
 * blocked. The database trigger holds the same limit; the failure tests pin the two together.
 */
export const MAX_TIMER_ATTEMPTS = 8;

/** False once the timer is known to have fired or been cancelled. A hidden timer counts as waiting. */
const stillWaiting = (timerId: string) =>
  sql`not exists (select 1 from workflow_timer_all where id = ${timerId} and status <> 'pending')`;

/**
 * Counts a failure and returns the id of the counting transaction, which the database also writes
 * on the row when this try reaches a limit. Null when there is nothing left to count: parked,
 * fired or cancelled.
 */
export async function recordTimerFailure(
  tx: TenantTransaction,
  timerId: string,
  errorCode: TimerErrorCode,
): Promise<string | null> {
  const result = await tx.execute<{ xact: string }>(sql`
    update workflow_timer_attempt
       set last_error_code = ${errorCode}
     where timer_id = ${timerId} and ${stillWaiting(timerId)}
     returning pg_current_xact_id()::text as xact
  `);
  return result.rows[0]?.xact ?? null;
}

/** Puts a parked timer back in the tick's queue with a fresh count. False when it is not parked. */
export async function retryParkedTimer(tx: TenantTransaction, timerId: string): Promise<boolean> {
  const result = await tx.execute(sql`
    update workflow_timer_attempt
       set last_error_code = null
     where timer_id = ${timerId} and ${stillWaiting(timerId)}
     returning timer_id
  `);
  return result.rows.length > 0;
}
