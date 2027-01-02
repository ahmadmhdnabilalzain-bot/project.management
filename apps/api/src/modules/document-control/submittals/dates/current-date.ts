/**
 * The date in force: the latest history row that moved it, else the date first given. Written as
 * SQL so that the register, its filter and My Work sort and filter by the same date they show.
 */
import { sql, type SQL } from 'drizzle-orm';

export type DateSide = 'review' | 'resubmission';

/** The kinds of row that move a date. A request or a refusal moves none. */
export const MOVING_KINDS = {
  review: ['review_due_set'],
  resubmission: ['resubmit_by_set', 'extension_granted'],
} as const;

const FIRST_COLUMN = { review: 'review_due_on', resubmission: 'resubmission_due_on' } as const;

/**
 * `from` is the name the revision has in the query (its table, or the alias of a sub-query). It is
 * code of ours and never input: it goes into the statement as an identifier.
 */
export function currentDue(side: DateSide, from: string): SQL<string | null> {
  const revision = sql.identifier(from);
  const kinds = sql.raw(MOVING_KINDS[side].map((kind) => `'${kind}'`).join(', '));
  return sql<string | null>`coalesce(
    (select moved.date_after from submittal_date_events moved
      where moved.revision_id = ${revision}.id and moved.kind in (${kinds})
      order by moved.seq desc limit 1),
    ${revision}.${sql.identifier(FIRST_COLUMN[side])})`;
}
