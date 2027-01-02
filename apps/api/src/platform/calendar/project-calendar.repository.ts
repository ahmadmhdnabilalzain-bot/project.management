/** SQL of the project calendars. Every method runs inside the caller's project-scoped transaction. */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { calendar } from '../database/schema/index.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';

export type ProjectCalendarKind = 'project' | 'schedule' | 'banking' | 'booking';

export interface ProjectCalendar {
  readonly id: string;
  readonly name: string;
  /** ISO weekdays: 1 is Monday, 7 is Sunday. */
  readonly weekdaysOff: readonly number[];
  readonly holidays: readonly string[];
  readonly extraWorkingDays: readonly string[];
  readonly hoursPerDay: number;
}

interface Scope {
  readonly tenantId: string;
  readonly projectId: string;
}

export class ProjectCalendarRepository {
  async list(
    tx: TenantTransaction,
    projectId: string,
    kind: ProjectCalendarKind,
  ): Promise<ProjectCalendar[]> {
    const rows = await tx
      .select()
      .from(calendar)
      .where(and(eq(calendar.projectId, projectId), eq(calendar.kind, kind)))
      .orderBy(asc(calendar.name), asc(calendar.id));
    return rows.map(({ id, name, weekdaysOff, holidays, extraWorkingDays, hoursPerDay }) => ({
      id,
      name,
      weekdaysOff,
      holidays,
      extraWorkingDays,
      hoursPerDay,
    }));
  }

  /**
   * Inserts or replaces calendars of one kind. False when an id belongs to a calendar of another
   * kind, which is left as it is.
   */
  async upsert(
    tx: TenantTransaction,
    scope: Scope,
    kind: ProjectCalendarKind,
    calendars: readonly ProjectCalendar[],
  ): Promise<boolean> {
    if (calendars.length === 0) return true;
    const written = await tx
      .insert(calendar)
      .values(
        calendars.map((one) => ({
          ...scope,
          ...one,
          kind,
          weekdaysOff: [...one.weekdaysOff],
          holidays: [...one.holidays],
          extraWorkingDays: [...one.extraWorkingDays],
        })),
      )
      .onConflictDoUpdate({
        target: [calendar.tenantId, calendar.projectId, calendar.id],
        set: {
          name: sql`excluded.name`,
          weekdaysOff: sql`excluded.weekdays_off`,
          holidays: sql`excluded.holidays`,
          extraWorkingDays: sql`excluded.extra_working_days`,
          hoursPerDay: sql`excluded.hours_per_day`,
        },
        setWhere: eq(calendar.kind, kind),
      })
      .returning({ id: calendar.id });
    return written.length === calendars.length;
  }

  async remove(
    tx: TenantTransaction,
    projectId: string,
    kind: ProjectCalendarKind,
    ids: readonly string[],
  ): Promise<void> {
    if (ids.length === 0) return;
    await tx
      .delete(calendar)
      .where(
        and(
          eq(calendar.projectId, projectId),
          eq(calendar.kind, kind),
          inArray(calendar.id, [...ids]),
        ),
      );
  }
}
