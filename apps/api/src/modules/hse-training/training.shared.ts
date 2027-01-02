import { and, asc, eq, gt, isNull, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import { participants } from '../../platform/database/schema/participants.js';
import { projectMembers } from '../../platform/database/schema/project-members.js';
import { expectedWorkers, type ExpectedWorker } from '../roster/index.js';
import { TrainingError } from './training.errors.js';

export interface TrainingCaller {
  readonly tenantId: string;
  readonly userId: string;
  /** The organisation the caller acts for: it owns what it records, and holds its people. */
  readonly orgId: string;
}

export const trainingScope = (
  caller: Pick<TrainingCaller, 'tenantId' | 'orgId'>,
  projectId: string,
): RequestScope => ({
  tenantId: caller.tenantId,
  projectId,
  partyOrgId: caller.orgId,
});

/** Under this many people, a count says who they were. */
export const COUNT_THRESHOLD = 5;

export const countSeenBy = (caller: TrainingCaller, ownerOrgId: string, count: number) =>
  ownerOrgId === caller.orgId || count >= COUNT_THRESHOLD ? count : null;

export interface Page<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

/** `rows` was read with one row more than the page: that row only says another page exists. */
export function pageOf<T extends { readonly id: string }>(rows: T[], limit: number): Page<T> {
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? (items.at(-1)?.id ?? null) : null };
}

export const afterCursor = (id: AnyPgColumn, cursor: string | undefined, ...filters: SQL[]) =>
  and(...filters, ...(cursor === undefined ? [] : [gt(id, cursor)]));

export const oldestFirst = (id: AnyPgColumn) => asc(id);

export const inProject = (
  columns: { tenantId: AnyPgColumn; projectId: AnyPgColumn },
  caller: TrainingCaller,
  projectId: string,
) => [eq(columns.tenantId, caller.tenantId), eq(columns.projectId, projectId)] as const;

/** The named presenter, who must sit on the project for the caller's organisation. */
export async function presenterOf(
  tx: TenantTransaction,
  caller: TrainingCaller,
  projectId: string,
  named: string | undefined,
): Promise<string> {
  if (named === undefined || named === caller.userId) return caller.userId;
  const [seat] = await tx
    .select({ userId: projectMembers.userId })
    .from(projectMembers)
    .innerJoin(
      participants,
      and(
        eq(participants.tenantId, projectMembers.tenantId),
        eq(participants.id, projectMembers.participantId),
      ),
    )
    .where(
      and(
        ...inProject(projectMembers, caller, projectId),
        eq(projectMembers.userId, named),
        eq(participants.organisationId, caller.orgId),
        eq(participants.status, 'active'),
        isNull(participants.deletedAt),
        isNull(projectMembers.deletedAt),
      ),
    )
    .limit(1);
  if (seat === undefined) throw new TrainingError('PRESENTER_UNKNOWN');
  return named;
}

/** Refuses a session that has not happened yet. */
export function assertHeld(heldOn: string, now: Date): void {
  if (heldOn > dubaiDateOf(now)) throw new TrainingError('HELD_IN_FUTURE');
}

/**
 * The listed workers, each of which the caller must hold and must have assigned to the project on
 * the day. Someone else's worker and a made-up id are answered alike.
 */
export async function requireDeployed(
  tx: TenantTransaction,
  projectId: string,
  day: string,
  workerIds: readonly string[],
): Promise<ReadonlyMap<string, ExpectedWorker>> {
  const deployed = new Map(
    (await expectedWorkers(tx, projectId, day)).map((row) => [row.workerId, row]),
  );
  if (!workerIds.every((id) => deployed.has(id))) throw new TrainingError('WORKER_NOT_DEPLOYED');
  return deployed;
}
