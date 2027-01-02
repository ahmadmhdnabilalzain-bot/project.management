import { WorkingCalendar, civilDate, dubaiDateOf } from '../../platform/calendar/index.js';
import { readCalendar } from '../../platform/calendar/calendar-admin.js';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { CursorList, CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { activeGates } from '../attendance-devices/index.js';
import {
  type EffectiveSwipe,
  readEffectiveSwipes,
  readLastSwipes,
  type Swipes,
} from '../attendance-events/index.js';
import { type ExpectedWorker, expectedWorkers, heldWorkerIds } from '../roster/index.js';
import {
  absentWorkers,
  dayWindow,
  type DayWindow,
  gateIsSilent,
  hasNoExitRecorded,
  lateArrivals,
  DAY_RULES,
  LOOKBACK_MILLISECONDS,
  musterOf,
} from './day-rules.js';
import { z } from 'zod';
import type {
  Absent,
  Late,
  Manpower,
  Muster,
  Presence,
  UnverifiedReason,
  PresenceQuery,
  Present,
} from '@pm/contracts';

/** More swipes than one company makes in a shift and a day; beyond it an answer says so. */
export const SWIPE_LIMIT = 50_000;
/** How many swipes dated ahead of the server are looked at for a waiting arrival. */
const AHEAD_LIMIT = 500;

export interface PresenceReader {
  readonly tenantId: string;
  readonly orgId: string;
  readonly userId: string;
}

export interface PresenceDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly cursors: Pick<CursorSigner, 'encode' | 'decode'>;
  readonly clock: Clock;
  /** Called when an answer was cut at `SWIPE_LIMIT`. */
  readonly onTruncated: (projectId: string, orgId: string) => void;
  readonly swipeLimit?: number;
}

const PRESENCE_CURSOR: CursorList<{ readonly since: string; readonly eventId: string }> = {
  name: 'attendance.presence',
  sort: '-since,-eventId',
  position: z.strictObject({ since: z.iso.datetime(), eventId: z.uuid() }),
};

const toPresent = (swipe: EffectiveSwipe): Present => ({
  eventId: swipe.eventId,
  workerReference: swipe.workerReference,
  person:
    swipe.workerId === null || swipe.fullName === null
      ? null
      : { workerId: swipe.workerId, fullName: swipe.fullName },
  employerOrganisationId: swipe.employerOrgId,
  deviceId: swipe.deviceId,
  deviceName: swipe.deviceName,
  since: swipe.time.toISOString(),
  assurance: swipe.assurance,
});

/** Newest arrival first; the id settles two of one instant. */
const newestFirst = (a: Present, b: Present) =>
  b.since.localeCompare(a.since) || b.eventId.localeCompare(a.eventId);

/**
 * The reads of presence. Every one runs as the caller's organisation, so row security gives it only
 * the events it is granted and only the names of the workers it holds.
 */
export class PresenceReads {
  constructor(private readonly deps: PresenceDependencies) {}

  async presence(
    reader: PresenceReader,
    projectId: string,
    { limit, cursor }: PresenceQuery,
  ): Promise<Presence> {
    const scope = {
      tenantId: reader.tenantId,
      filters: { projectId, orgId: reader.orgId, userId: reader.userId },
    };
    const after =
      cursor === undefined ? undefined : this.deps.cursors.decode(PRESENCE_CURSOR, scope, cursor);
    const muster = await this.lists(reader, projectId);
    const onSite = [...muster.accountedFor, ...muster.lowAssurance]
      .sort(newestFirst)
      // The cursor is the last entry shown; the page goes on with what sorts behind it.
      .filter((entry) => after === undefined || newestFirst({ ...entry, ...after }, entry) < 0);
    const data = onSite.slice(0, limit);
    const last = data.at(-1);
    return {
      at: muster.at,
      data,
      page: {
        limit,
        nextCursor:
          onSite.length > limit && last !== undefined
            ? this.deps.cursors.encode(PRESENCE_CURSOR, scope, {
                since: last.since,
                eventId: last.eventId,
              })
            : null,
      },
      // Only the swipe limit cuts this list; silent gates are told on the muster.
      complete: muster.readAll,
    };
  }

  /** The evacuation list. A silent gate makes it incomplete: people may be inside unrecorded. */
  async muster(reader: PresenceReader, projectId: string): Promise<Muster> {
    // The gates first: a backlog that arrives between the two reads then leaves its gate looking
    // silent. Read the other way round, the list could claim `complete` and miss those swipes.
    const active = await this.inScope(reader, projectId, (tx) =>
      activeGates(tx, projectId, reader.orgId),
    );
    const { readAll, now, ...found } = await this.lists(reader, projectId, 'sinceArrival');
    const everyone = [...found.accountedFor, ...found.lowAssurance, ...found.unconfirmed];
    const isEarlier = (entry: Present) => hasNoExitRecorded(new Date(entry.since), now);
    const today = <Entry extends Present>(entries: readonly Entry[]) =>
      entries.filter((entry) => !isEarlier(entry));
    const lists = {
      at: found.at,
      accountedFor: today(found.accountedFor),
      lowAssurance: today(found.lowAssurance),
      unconfirmed: today(found.unconfirmed),
      noExit: everyone
        .filter(isEarlier)
        .map((entry) => ({
          ...entry,
          reason: 'reason' in entry ? (entry.reason as UnverifiedReason | null) : null,
        }))
        .sort(newestFirst),
    };
    const gates = active
      .filter((gate) => gate.run)
      .map(({ deviceId, name, lastReceivedAt }) => ({
        deviceId,
        name,
        lastReceivedAt: lastReceivedAt?.toISOString() ?? null,
        silent: gateIsSilent(lastReceivedAt, now),
      }));
    const otherSilentGates = active.filter(
      (gate) => !gate.run && gateIsSilent(gate.lastReceivedAt, now),
    ).length;
    const complete = readAll && otherSilentGates === 0 && gates.every((gate) => !gate.silent);
    return { ...lists, gates, otherSilentGates, complete };
  }

  /**
   * Who is inside now; `readAll` is false when there were more swipes than one answer reads.
   * `shift` looks one shift back. `sinceArrival` adds, for every worker the caller holds, the last
   * swipe however old: nobody leaves the emergency list until an exit is recorded.
   */
  private async lists(
    reader: PresenceReader,
    projectId: string,
    span: 'shift' | 'sinceArrival' = 'shift',
  ) {
    const now = this.deps.clock.now();
    const shiftStart = new Date(now.getTime() - LOOKBACK_MILLISECONDS);
    const { swipes, complete } = await this.inScope(reader, projectId, async (tx) => {
      const recent = await this.swipes(tx, reader, projectId, shiftStart);
      if (span === 'shift') return recent;
      const last = await readLastSwipes(tx, {
        tenantId: reader.tenantId,
        projectId,
        workerIds: await heldWorkerIds(tx, projectId),
        before: new Date(now.getTime() + DAY_RULES.clockAheadMinutes * 60_000 + 1),
      });
      const seen = new Set(recent.swipes.map((swipe) => swipe.eventId));
      return {
        swipes: [...recent.swipes, ...last.filter((swipe) => !seen.has(swipe.eventId))],
        complete: recent.complete,
      };
    });
    const lists = musterOf(swipes, now, span === 'shift' ? LOOKBACK_MILLISECONDS : Infinity);
    return {
      now,
      at: now.toISOString(),
      accountedFor: lists.accountedFor.map(toPresent).sort(newestFirst),
      lowAssurance: lists.lowAssurance.map(toPresent).sort(newestFirst),
      unconfirmed: lists.unconfirmed
        .map((swipe) => ({
          ...toPresent(swipe),
          reason: swipe.unverifiedReason as UnverifiedReason | null,
        }))
        .sort(newestFirst),
      readAll: complete,
    };
  }

  /** The caller's own held workers, live and exact however few. */
  async ownCounts(
    reader: PresenceReader,
    projectId: string,
  ): Promise<{ onSiteNow: number; presentToday: number }> {
    const now = this.deps.clock.now();
    const today = dayWindow(dubaiDateOf(now));
    const shiftStart = now.getTime() - LOOKBACK_MILLISECONDS;
    const { swipes } = await this.inScope(reader, projectId, (tx) =>
      this.swipes(tx, reader, projectId, new Date(Math.min(today.start.getTime(), shiftStart))),
    );
    const own = swipes.filter((swipe) => swipe.holderOrgId === reader.orgId);
    const inside = musterOf(own, now);
    const arrived = own.filter(
      (swipe) =>
        swipe.state === 'verified' &&
        swipe.direction === 'in' &&
        swipe.time >= today.start &&
        swipe.time <= now,
    );
    return {
      onSiteNow: inside.accountedFor.length + inside.lowAssurance.length,
      presentToday: new Set(arrived.map((swipe) => swipe.personKey)).size,
    };
  }

  async late(reader: PresenceReader, projectId: string, day?: string): Promise<Late> {
    const { window, workingDay, swipes, workers, complete } = await this.day(
      reader,
      projectId,
      day,
    );
    const own = new Map(workers.map((worker) => [worker.workerId, worker]));
    const late = workingDay ? lateArrivals(swipes, window) : [];
    return {
      day: window.day,
      workingDay,
      lateAfter: window.lateAfter.toISOString(),
      data: late.flatMap((swipe) => {
        const worker = own.get(swipe.personKey);
        return worker === undefined
          ? []
          : [{ ...named(worker), arrivedAt: swipe.time.toISOString() }];
      }),
      complete,
    };
  }

  async absent(reader: PresenceReader, projectId: string, day?: string): Promise<Absent> {
    const { window, workingDay, swipes, workers, complete } = await this.day(
      reader,
      projectId,
      day,
    );
    const due = this.deps.clock.now() >= window.absentAt;
    const byId = new Map(workers.map((worker) => [worker.workerId, worker]));
    const absences = workingDay && due ? absentWorkers([...byId.keys()], swipes, window) : [];
    return {
      day: window.day,
      workingDay,
      absentAt: window.absentAt.toISOString(),
      due,
      data: absences.flatMap(({ personKey, pendingConfirmation }) => {
        const worker = byId.get(personKey);
        return worker === undefined
          ? []
          : [{ ...named(worker), tradeCode: worker.tradeCode, pendingConfirmation }];
      }),
      complete,
    };
  }

  /** `AttendanceManpower.get` (design section 9.5), for the caller's own organisation. */
  async manpower(reader: PresenceReader, projectId: string, day?: string): Promise<Manpower> {
    const { window, swipes, workers, complete } = await this.day(reader, projectId, day);
    const trades = new Map(workers.map((worker) => [worker.workerId, worker.tradeCode]));
    const arrived = new Map<string, EffectiveSwipe>();
    for (const swipe of swipes) {
      const onTheDay = swipe.time >= window.start && swipe.time < window.end;
      if (onTheDay && swipe.direction === 'in' && swipe.state === 'verified') {
        arrived.set(swipe.personKey, swipe);
      }
    }
    const lines = new Map<string, Manpower['lines'][number]>();
    for (const { personKey, holderOrgId, employerOrgId } of arrived.values()) {
      if (holderOrgId !== reader.orgId || employerOrgId === null) continue;
      const tradeCode = trades.get(personKey) ?? null;
      const key = `${employerOrgId}:${tradeCode ?? ''}`;
      const line = lines.get(key) ?? {
        employerOrganisationId: employerOrgId,
        tradeCode,
        people: 0,
      };
      lines.set(key, { ...line, people: line.people + 1 });
    }
    const sorted = [...lines.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, l]) => l);
    return {
      day: window.day,
      lines: sorted,
      total: sorted.reduce((sum, line) => sum + line.people, 0),
      complete,
    };
  }

  /** What late, absent and manpower read: the day, its swipes and the caller's own workers. */
  private day(reader: PresenceReader, projectId: string, day: string | undefined) {
    const window: DayWindow = dayWindow(
      day === undefined ? dubaiDateOf(this.deps.clock.now()) : civilDate(day),
    );
    return this.inScope(reader, projectId, async (tx) => {
      const entries = await readCalendar(tx);
      const calendar = new WorkingCalendar({
        weekendDays: entries.weekendDays as ConstructorParameters<
          typeof WorkingCalendar
        >[0]['weekendDays'],
        holidays: entries.holidays.map((holiday) => holiday.date),
      });
      const from = new Date(window.start.getTime() - LOOKBACK_MILLISECONDS);
      const read = await this.swipes(tx, reader, projectId, from, window.end);
      return {
        ...read,
        window,
        workingDay: calendar.isWorkingDay(window.day),
        workers: await expectedWorkers(tx, projectId, window.day),
      };
    });
  }

  /**
   * The swipes of a span. What is dated ahead of the server is read on its own, under its own
   * limit, and only its waiting arrivals are kept: a device with a wrong clock must not use up the
   * limit and push real swipes out of the answer.
   */
  private async swipes(
    tx: TenantTransaction,
    { tenantId, orgId }: PresenceReader,
    projectId: string,
    from: Date,
    to?: Date,
  ): Promise<Swipes> {
    const query = { tenantId, projectId, orgId };
    // One millisecond on, because the end of a span is exclusive.
    const ahead = new Date(
      this.deps.clock.now().getTime() + DAY_RULES.clockAheadMinutes * 60_000 + 1,
    );
    const past = await readEffectiveSwipes(tx, {
      ...query,
      from,
      to: to !== undefined && to < ahead ? to : ahead,
      limit: this.deps.swipeLimit ?? SWIPE_LIMIT,
    });
    const future =
      to !== undefined && to <= ahead
        ? { swipes: [], complete: true }
        : await readEffectiveSwipes(tx, {
            ...query,
            from: ahead,
            ...(to === undefined ? {} : { to }),
            limit: AHEAD_LIMIT,
          });
    // A swipe dated ahead that the holder put right now carries the corrected time, and counts.
    const believed = future.swipes.filter(
      (swipe) => swipe.time < ahead || (swipe.state === 'unverified' && swipe.direction === 'in'),
    );
    const complete = past.complete && future.complete;
    if (!complete) this.deps.onTruncated(projectId, orgId);
    // A correction may move a swipe out of the span it was read in: every rule in `day-rules.ts`
    // bounds its own window, so nothing is filtered by time here.
    return { swipes: [...believed, ...past.swipes], complete };
  }

  private inScope<T>(
    { tenantId, orgId }: PresenceReader,
    projectId: string,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    return this.deps.database.withScope({ tenantId, projectId, partyOrgId: orgId }, work);
  }
}

const named = (worker: ExpectedWorker) => ({
  person: { workerId: worker.workerId, fullName: worker.fullName },
  employerOrganisationId: worker.employerOrgId,
});
