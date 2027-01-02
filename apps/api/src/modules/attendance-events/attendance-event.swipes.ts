import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { attendanceDevices, workers } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { recordPartyGrant } from '../../platform/grants/record-party-grant.schema.js';
import { lowestIdAt } from './attendance-event.repository.js';
import { attendanceEventDecisions, attendanceEvents } from './attendance-event.schema.js';
import type { Assurance } from './vocabulary.js';

/** One swipe as it counts now: decided, and without the events a confirmed correction replaced. */
export interface EffectiveSwipe {
  readonly eventId: string;
  readonly personKey: string;
  readonly direction: 'in' | 'out';
  readonly time: Date;
  readonly state: 'verified' | 'unverified';
  readonly assurance: Assurance | null;
  readonly unverifiedReason: string | null;
  readonly workerReference: string;
  readonly workerId: string | null;
  /** Null unless the caller holds the worker: row security keeps the name. */
  readonly fullName: string | null;
  readonly holderOrgId: string | null;
  readonly employerOrgId: string | null;
  readonly deviceId: string | null;
  readonly deviceName: string | null;
}

export interface SwipeQuery {
  readonly tenantId: string;
  readonly projectId: string;
  readonly orgId: string;
  readonly from: Date;
  /** Exclusive. */
  readonly to?: Date;
  readonly limit: number;
}

export interface Swipes {
  readonly swipes: EffectiveSwipe[];
  /** False: the span holds more swipes than `limit`, and the oldest were not read. */
  readonly complete: boolean;
}

/**
 * The swipes the organisation is granted in a span of device time, newest first. It starts from the
 * organisation's own grants, whose ids sort by device time, so its cost does not depend on what
 * others hold. A refused swipe is left out, and one whose correction was confirmed gives way to it.
 */
export async function readEffectiveSwipes(
  tx: TenantTransaction,
  { tenantId, projectId, orgId, from, to, limit }: SwipeQuery,
): Promise<Swipes> {
  // Read on their own first: whether the span was cut is decided before anything is filtered out.
  const granted = await tx
    .select({ id: recordPartyGrant.recordId })
    .from(recordPartyGrant)
    .where(
      and(
        eq(recordPartyGrant.tenantId, tenantId),
        eq(recordPartyGrant.projectId, projectId),
        eq(recordPartyGrant.orgId, orgId),
        // A literal, so that the partial index applies.
        sql`${recordPartyGrant.recordType} = 'attendance_event'`,
        gte(recordPartyGrant.recordId, lowestIdAt(from.getTime())),
        to === undefined ? undefined : lt(recordPartyGrant.recordId, lowestIdAt(to.getTime())),
      ),
    )
    .orderBy(desc(recordPartyGrant.recordId))
    .limit(limit + 1);
  const complete = granted.length <= limit;
  const ids = granted.slice(0, limit).map(({ id }) => id);
  return { swipes: await swipesOf(tx, { tenantId, projectId }, ids), complete };
}

export interface LastSwipeQuery {
  readonly tenantId: string;
  readonly projectId: string;
  readonly workerIds: readonly string[];
  /** Exclusive: a verified swipe dated later is not believed. */
  readonly before: Date;
}

/**
 * For each of these workers, the last swipe that counts and the last arrival that still waits for a
 * decision, however old. One index probe each, newest first, so the cost grows with the number of
 * workers and not with their history (`attendance-events.cost.integration.test.ts`). The literals
 * let the partial index apply.
 */
export async function readLastSwipes(
  tx: TenantTransaction,
  { tenantId, projectId, workerIds, before }: LastSwipeQuery,
): Promise<EffectiveSwipe[]> {
  if (workerIds.length === 0) return [];
  // Row security makes the planner overrate this query, so it compiled it just in time: 2.6 s of
  // compiling for 0.1 s of reading at 5,000 workers. For this transaction only.
  await tx.execute(sql`set local jit = off`);
  const { rows } = await tx.execute<{ id: string }>(
    lastSwipeIds({ tenantId, projectId, workerIds, before }),
  );
  return swipesOf(
    tx,
    { tenantId, projectId },
    rows.map(({ id }) => id),
  );
}

/** Exported for the cost test, which explains it. */
export function lastSwipeIds({ tenantId, projectId, workerIds, before }: LastSwipeQuery) {
  const ofWorker = sql`event.tenant_id = ${tenantId} and event.project_id = ${projectId}
    and event.worker_id = held.worker_id
    and not exists (
      select 1 from attendance_event correction
      join attendance_event_decision confirmation
        on confirmation.tenant_id = correction.tenant_id and confirmation.event_id = correction.id
      where correction.tenant_id = event.tenant_id and correction.corrects_event_id = event.id
        and confirmation.decision = 'confirmed')`;
  const decisionOn = sql`attendance_event_decision decision
    on decision.tenant_id = event.tenant_id and decision.event_id = event.id`;
  return sql`
    select last.id from unnest(${sql.param(workerIds)}::uuid[]) as held(worker_id)
    cross join lateral (
      (select event.id from attendance_event event left join ${decisionOn}
        where ${ofWorker} and event.id < ${lowestIdAt(before.getTime())}
          and (decision.decision = 'confirmed'
            or (decision.decision is null and event.verification = 'verified'))
        order by event.id desc limit 1)
      union all
      (select event.id from attendance_event event left join ${decisionOn}
        where ${ofWorker} and event.verification = 'unverified' and event.direction = 'in'
          and decision.decision is null
          -- A row of a refused file is no arrival, and must not hide an older one.
          and event.unverified_reason is distinct from 'IMPORT_REJECTED'
        order by event.id desc limit 1)
    ) last`;
}

/** These events as they count now: a refused one is left out, a corrected one gives way. */
async function swipesOf(
  tx: TenantTransaction,
  { tenantId, projectId }: { readonly tenantId: string; readonly projectId: string },
  ids: readonly string[],
): Promise<EffectiveSwipe[]> {
  const rows = await tx
    .select({
      eventId: attendanceEvents.id,
      workerReference: attendanceEvents.workerRef,
      workerId: attendanceEvents.workerId,
      fullName: workers.fullName,
      holderOrgId: attendanceEvents.holderOrgId,
      employerOrgId: attendanceEvents.employerOrgId,
      deviceId: attendanceEvents.deviceId,
      deviceName: attendanceDevices.name,
      direction: attendanceEvents.direction,
      time: attendanceEvents.deviceTime,
      assurance: attendanceEvents.assurance,
      unverifiedReason: attendanceEvents.unverifiedReason,
      verification: attendanceEvents.verification,
      decision: attendanceEventDecisions.decision,
    })
    .from(attendanceEvents)
    .leftJoin(
      workers,
      and(
        eq(workers.tenantId, attendanceEvents.tenantId),
        eq(workers.id, attendanceEvents.workerId),
      ),
    )
    .leftJoin(
      attendanceDevices,
      and(
        eq(attendanceDevices.tenantId, attendanceEvents.tenantId),
        eq(attendanceDevices.id, attendanceEvents.deviceId),
      ),
    )
    .leftJoin(
      attendanceEventDecisions,
      and(
        eq(attendanceEventDecisions.tenantId, attendanceEvents.tenantId),
        eq(attendanceEventDecisions.eventId, attendanceEvents.id),
      ),
    )
    .where(
      and(
        eq(attendanceEvents.tenantId, tenantId),
        eq(attendanceEvents.projectId, projectId),
        // One array parameter: the planner cannot start from the events, and any number of ids fits.
        sql`${attendanceEvents.id} = any(${sql.param(ids)}::uuid[])`,
      ),
    )
    .orderBy(desc(attendanceEvents.id));
  const superseded = await readSuperseded(tx, ids);
  const swipes = rows.flatMap<EffectiveSwipe>(({ verification, decision, ...row }) => {
    // A refused entry and a row of a refused file say nothing about where anybody is.
    if (decision === 'rejected' || row.unverifiedReason === 'IMPORT_REJECTED') return [];
    const swipe: EffectiveSwipe = {
      ...row,
      direction: row.direction as EffectiveSwipe['direction'],
      assurance: row.assurance as Assurance | null,
      personKey: row.workerId ?? `${row.deviceId ?? ''}:${row.workerReference}`,
      state: decision === 'confirmed' || verification === 'verified' ? 'verified' : 'unverified',
    };
    const correction = superseded.get(row.eventId);
    if (correction === undefined) return [swipe];
    // The correction is among the caller's own rows. Another company's gate is not granted it, so
    // there the swipe stays, with what the holder put right.
    return correction.held
      ? []
      : [
          {
            ...swipe,
            direction: correction.direction,
            time: correction.time,
            assurance: null,
            unverifiedReason: null,
            state: 'verified' as const,
          },
        ];
  });
  return swipes;
}

interface Correction {
  readonly direction: EffectiveSwipe['direction'];
  readonly time: Date;
  /** The caller is granted the correction itself. */
  readonly held: boolean;
}

/**
 * Which of these events a confirmed correction replaced. Asked of a definer function, because row
 * security hides a correction from every company but the holder (`attendance_superseded`).
 */
async function readSuperseded(
  tx: TenantTransaction,
  ids: readonly string[],
): Promise<Map<string, Correction>> {
  const { rows } = await tx.execute<{
    event_id: string;
    direction: EffectiveSwipe['direction'];
    device_time: Date | string;
    held: boolean;
  }>(sql`select * from attendance_superseded(${sql.param(ids)}::uuid[])`);
  return new Map(
    rows.map((row) => [
      row.event_id,
      { direction: row.direction, time: new Date(row.device_time), held: row.held },
    ]),
  );
}
