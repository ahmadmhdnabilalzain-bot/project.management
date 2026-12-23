import { sql } from 'drizzle-orm';
import { integer, text, timestamp, uuid, type PgColumn, type PgTable } from 'drizzle-orm/pg-core';
import type { TenantTransaction } from '../../database/tenant-transaction.js';
import type { FailureDetail } from './effect-failure.js';

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed';

/** One delivery's hold on one job. The token is new for every claim. */
export interface JobLease {
  readonly jobId: string;
  readonly token: string;
}

export type JobClaim =
  | { readonly status: 'claimed'; readonly expiredLeases: number }
  | { readonly status: 'held'; readonly retryInMs: number }
  /** Succeeded or failed. */
  | { readonly status: 'finished' }
  /** No such row under this transaction's scope. */
  | { readonly status: 'missing' }
  /** Readable and free, but the claim does not match it: waiting would not help. */
  | { readonly status: 'unclaimable' };

export type JobEnd =
  | { readonly status: 'succeeded' }
  /** `queued` releases the job for a retry; both keep the code of what went wrong. */
  | {
      readonly status: 'queued' | 'failed';
      readonly code: string;
      /** Written only by a table with a `failureDetail` column; cleared by every other end. */
      readonly detail?: FailureDetail;
    };

/** What the outside-effect consumer needs from a feature's job table. */
export interface LeasedJobStore {
  /** Takes a queued job, or one whose lease has run out, and counts that expiry. */
  claim(tx: TenantTransaction, lease: JobLease & { readonly leaseMs: number }): Promise<JobClaim>;
  /** Ends the hold only while it is still this lease's; `false` when it was taken over. */
  finish(tx: TenantTransaction, lease: JobLease, end: JobEnd): Promise<boolean>;
}

/**
 * The columns a job table needs. Its migration adds a check on `status`, its own scope columns
 * and row security, and grants `pm_app` SELECT and UPDATE.
 */
export const leasedJobColumns = () => ({
  id: uuid('id').primaryKey(),
  status: text('status').$type<JobStatus>().notNull().default('queued'),
  leaseToken: uuid('lease_token'),
  leaseUntil: timestamp('lease_until', { withTimezone: true }),
  expiredLeases: integer('expired_leases').notNull().default(0),
  failureCode: text('failure_code'),
});

export type LeasedJobTable = PgTable &
  Record<keyof ReturnType<typeof leasedJobColumns>, PgColumn> & {
    /** Optional: a `jsonb` column for {@link FailureDetail}. */
    readonly failureDetail?: PgColumn;
  };

/**
 * The lease statements over any table with {@link leasedJobColumns}, under the transaction's row
 * security. Time is the database's, so workers with different clocks agree on an expiry.
 */
export function createTableJobStore(table: LeasedJobTable): LeasedJobStore {
  const column = (value: PgColumn) => sql.identifier(value.name);
  const status = column(table.status);
  const leaseToken = column(table.leaseToken);
  const leaseUntil = column(table.leaseUntil);
  const expiredLeases = column(table.expiredLeases);

  return {
    async claim(tx, { jobId, token, leaseMs }) {
      // One statement: of two claims, the second waits for the row and then no longer matches.
      const take = async (): Promise<JobClaim | undefined> => {
        const claimed = await tx.execute<{ expired: number }>(sql`
          update ${table}
          set ${status} = 'running',
              ${leaseToken} = ${token},
              ${leaseUntil} = now() + make_interval(secs => ${leaseMs}::double precision / 1000),
              ${expiredLeases} = ${expiredLeases} + case when ${status} = 'running' then 1 else 0 end
          where ${table.id} = ${jobId}
            and (${status} = 'queued' or (${status} = 'running' and ${leaseUntil} <= now()))
          returning ${expiredLeases} as expired`);
        const [taken] = claimed.rows;
        return taken && { status: 'claimed', expiredLeases: taken.expired };
      };
      /** What the row says about a claim that matched nothing; `undefined` when it looks free. */
      const refusal = async (): Promise<JobClaim | undefined> => {
        const current = await tx.execute<{ status: JobStatus; remaining: number | null }>(sql`
          select ${status} as status,
                 ceil(extract(epoch from ${leaseUntil} - now()) * 1000)::int as remaining
          from ${table} where ${table.id} = ${jobId}`);
        const [row] = current.rows;
        if (row === undefined) {
          return { status: 'missing' };
        }
        if (row.status === 'succeeded' || row.status === 'failed') {
          return { status: 'finished' };
        }
        const remaining = row.remaining ?? 0;
        return row.status === 'running' && remaining > 0
          ? { status: 'held', retryInMs: remaining }
          : undefined;
      };
      const first = (await take()) ?? (await refusal());
      if (first !== undefined) {
        return first;
      }
      // The holder may have released the job between the two statements: try once more.
      return (await take()) ?? (await refusal()) ?? { status: 'unclaimable' };
    },

    async finish(tx, { jobId, token }, end) {
      const code = end.status === 'succeeded' ? null : end.code;
      const detail = end.status === 'succeeded' ? undefined : end.detail;
      const detailSet =
        table.failureDetail === undefined
          ? sql``
          : sql`, ${column(table.failureDetail)} = ${detail === undefined ? null : JSON.stringify(detail)}::jsonb`;
      const ended = await tx.execute(sql`
        update ${table}
        set ${status} = ${end.status},
            ${leaseToken} = null,
            ${leaseUntil} = null,
            ${column(table.failureCode)} = ${code}${detailSet}
        where ${table.id} = ${jobId} and ${leaseToken} = ${token}
        returning 1`);
      return ended.rows.length === 1;
    },
  };
}
