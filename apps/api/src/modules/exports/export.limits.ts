/**
 * How much one may ask for (ADR-0017 D6). A job's row is its company's alone, so the company's
 * projects are counted one by one, each in its own scope.
 */
import { MAX_EXPORT_REQUESTS_PER_HOUR, MAX_WAITING_EXPORTS, PROBLEM_CODES } from '@pm/contracts';
import { and, count, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../platform/database/database.js';
import { participants } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import type { ExportSeat } from './export-dataset.js';
import { documentExportJobs } from './export.schema.js';

const HOUR_MS = 3_600_000;
/**
 * A job that is not finished by now never will be: every retry of its delivery has run. It no
 * longer counts as waiting, and the cleanup marks it failed.
 */
export const EXPORT_STALL_AFTER_MS = HOUR_MS;
/** How often the cleanup runs. */
export const EXPORT_CLEANUP_EVERY_MS = 900_000;

export interface ExportLoad {
  /** Asked for by this person in the last hour. */
  readonly recent: number;
  /** Of this company, still to be made. */
  readonly waiting: number;
}

/**
 * Requests of one company wait for each other from here to their commit, so that two never both
 * find the last free place. Its other projects are counted before, without this lock.
 */
export async function takeTurn(tx: TenantTransaction, orgId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`exports:${orgId}`}, 0))`);
}

export async function loadIn(
  tx: TenantTransaction,
  seat: ExportSeat,
  now: Date,
): Promise<ExportLoad> {
  const jobs = documentExportJobs;
  const [recent] = await tx
    .select({ n: count() })
    .from(jobs)
    .where(
      and(
        eq(jobs.requestedBy, seat.principal.userId),
        gt(jobs.createdAt, new Date(now.getTime() - HOUR_MS)),
      ),
    );
  const [waiting] = await tx
    .select({ n: count() })
    .from(jobs)
    .where(
      and(
        inArray(jobs.status, ['queued', 'running']),
        gt(jobs.createdAt, new Date(now.getTime() - EXPORT_STALL_AFTER_MS)),
      ),
    );
  return { recent: recent?.n ?? 0, waiting: waiting?.n ?? 0 };
}

/** What the company's other projects hold; the one of the request is counted with its insert. */
export async function loadElsewhere(
  database: Pick<Database, 'withScope'>,
  seat: ExportSeat,
  now: Date,
): Promise<ExportLoad> {
  const { tenantId, orgId: partyOrgId } = seat.principal;
  const projects = await database.withScope(seat.scope, (tx) =>
    tx
      .selectDistinct({ id: participants.projectId })
      .from(participants)
      .where(and(eq(participants.organisationId, partyOrgId), isNull(participants.deletedAt))),
  );
  let load: ExportLoad = { recent: 0, waiting: 0 };
  for (const { id: projectId } of projects.filter(({ id }) => id !== seat.projectId)) {
    const there = await database.withScope({ tenantId, projectId, partyOrgId }, (tx) =>
      loadIn(tx, seat, now),
    );
    load = { recent: load.recent + there.recent, waiting: load.waiting + there.waiting };
  }
  return load;
}

export function assertWithinLimits(here: ExportLoad, elsewhere: ExportLoad): void {
  const over =
    here.recent + elsewhere.recent >= MAX_EXPORT_REQUESTS_PER_HOUR
      ? 'Too many exports in the last hour. Try later.'
      : here.waiting + elsewhere.waiting >= MAX_WAITING_EXPORTS
        ? 'Too many exports are still waiting. Try later.'
        : undefined;
  if (over !== undefined) throw new DomainError(PROBLEM_CODES.rateLimited, 429, over);
}
