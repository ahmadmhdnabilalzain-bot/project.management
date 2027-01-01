import type { BriefSectionSource } from '../../../platform/briefs/brief-sections.js';
import { addDubaiDays } from '../../../platform/calendar/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { InspectionReads } from './inspection.read.js';

/** Items listed; the total counts them all. */
const LISTED = 20;

/** "Inspections coming up": the agreed times within the look-ahead the reader asked for. */
export function inspectionBriefSection(
  database: Pick<Database, 'withScope'>,
  reads: Pick<InspectionReads, 'upcoming'>,
): BriefSectionSource<'upcoming_inspections'> {
  return {
    id: 'upcoming_inspections',
    permission: 'wir:view',
    read: (viewer, { now, lookAheadDays }) =>
      database.withScope(
        { tenantId: viewer.principal.tenantId, projectId: viewer.projectId },
        async (tx) => {
          const until = addDubaiDays(now, lookAheadDays);
          const { total, items } = await reads.upcoming(tx, viewer, { from: now, until }, LISTED);
          return total === 0 ? null : { total, items };
        },
      ),
  };
}
