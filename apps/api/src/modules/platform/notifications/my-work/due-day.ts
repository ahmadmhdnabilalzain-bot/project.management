/**
 * Work that is due on a day, not at an instant: it is due at the end of that day in the UAE. A
 * work source that reads such a column orders and pages by these, as My Work does.
 */
import { and, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { WorkQuery } from '../ports.js';

/** The end of the day in the UAE (UTC+4, no summer time), written as My Work writes instants. */
export const dueAtEndOfDay = (day: string): string =>
  new Date(`${day}T23:59:59+04:00`).toISOString().replace('Z', '000Z');

/**
 * The part of the order of My Work that a due day decides, over the day itself: the end of a day
 * sorts as the day does.
 */
export function placedWithin(
  day: SQL<string | null> | SQL.Aliased<string | null> | AnyColumn,
  id: AnyColumn | SQL.Aliased<string>,
  { after, dueBy }: Pick<WorkQuery, 'after' | 'dueBy'>,
): SQL | undefined {
  const instant = sql`((${day} + time '23:59:59') at time zone 'Asia/Dubai')`;
  const due = dueBy === undefined ? undefined : sql`${instant} <= ${dueBy}::timestamptz`;
  if (after === undefined) return due;
  if (after.dueAt === null) return and(due, sql`${day} is null and ${id} > ${after.id}`);
  const at = sql`${after.dueAt}::timestamptz`;
  return and(
    due,
    sql`(${day} is null or ${instant} > ${at} or (${instant} = ${at} and ${id} > ${after.id}))`,
  );
}
