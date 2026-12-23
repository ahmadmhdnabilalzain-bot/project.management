/**
 * The order of two locks: the project's grant lock (RULINGS §20) and the tenant's audit chain.
 * Every command that takes both takes them in that order, or two of them can deadlock.
 */
import type pg from 'pg';
import { chainLockKey } from '../../src/platform/audit/audit-writer.js';

const POLL_MS = 20;
const POLLS = 500;

/** The lock a waiting or holding backend has on a 64-bit advisory key. */
const ADVISORY = `locktype = 'advisory' and objsubid = 1
  and ((classid::bigint << 32) | objid::bigint)`;

/**
 * Holds the audit chain from a second connection, runs `work` until it waits for the chain, and
 * returns the mode in which it holds the project's grant lock at that moment (`null`: not at all).
 */
export async function grantLockWhenAuditing(
  pool: pg.Pool,
  { tenantId, projectId }: { readonly tenantId: string; readonly projectId: string },
  work: () => Promise<unknown>,
): Promise<string | null> {
  const chain = String(chainLockKey(tenantId));
  const holder = await pool.connect();
  let running: Promise<unknown> = Promise.resolve();
  try {
    await holder.query('begin');
    await holder.query('select pg_advisory_xact_lock($1::bigint)', [chain]);
    running = work();
    // Awaited below; a failure before then is not an unhandled one.
    running.catch(() => undefined);
    for (let poll = 0; poll < POLLS; poll += 1) {
      const waiting = await holder.query<{ pid: number }>(
        `select pid from pg_locks where not granted and ${ADVISORY} = $1::bigint`,
        [chain],
      );
      const pid = waiting.rows[0]?.pid;
      if (pid !== undefined) {
        const held = await holder.query<{ mode: string }>(
          `select mode from pg_locks where granted and pid = $1
              and ${ADVISORY} = hashtextextended($2, 0)`,
          [pid, `pm.grants.project:${tenantId}:${projectId}`],
        );
        return held.rows[0]?.mode ?? null;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    throw new Error('The work never reached the audit chain.');
  } finally {
    await holder.query('rollback');
    holder.release();
    await running;
  }
}
