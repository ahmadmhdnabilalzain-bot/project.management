import { sql } from 'drizzle-orm';
import type { Database } from '../../platform/database/database.js';

/** What may be published of one company, or of the others together. Null: not shown. */
export interface PublishedCounts {
  readonly onSiteNow: number | null;
  readonly presentToday: number | null;
}

export interface PublishedPresence {
  /** The last full quarter hour: the database chooses it, never the caller. */
  readonly asOf: Date;
  readonly companies: ReadonlyMap<string, PublishedCounts>;
  readonly others: PublishedCounts | null;
}

/**
 * Presence by company across holders (named-people-privacy.md section 5). The definer function
 * applies the small-count rule, so a number that may not be shown never reaches this process.
 */
export async function readPublishedPresence(
  database: Pick<Database, 'withScope'>,
  tenantId: string,
  projectId: string,
): Promise<PublishedPresence> {
  const { rows } = await database.withScope({ tenantId, projectId }, (tx) =>
    tx.execute<{
      as_of: Date | string;
      row_kind: 'company' | 'others' | null;
      organisation_id: string | null;
      on_site: number | null;
      present_today: number | null;
    }>(sql`select * from attendance_presence_counts()`),
  );
  const [first] = rows;
  // The function answers at least one row, which carries the instant.
  if (first === undefined) throw new Error('attendance_presence_counts returned no row');
  const companies = new Map<string, PublishedCounts>();
  let others: PublishedCounts | null = null;
  for (const row of rows) {
    const counts = { onSiteNow: row.on_site, presentToday: row.present_today };
    if (row.row_kind === 'others') others = counts;
    else if (row.organisation_id !== null) companies.set(row.organisation_id, counts);
  }
  return { asOf: new Date(first.as_of), companies, others };
}
