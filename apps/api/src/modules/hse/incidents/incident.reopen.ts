/**
 * A class that turns serious makes a basic investigation too small, and its acceptance may have
 * been the investigator’s own. It is written again in full and accepted by somebody else.
 */
import type { IncidentClass } from '@pm/contracts';
import { addDays, dubaiDateOf } from '../../../platform/calendar/index.js';
import { StaleVersionError } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { isSerious } from './domain/classification.js';
import { INVESTIGATION_DAYS } from './domain/followup.js';
import type { IncidentFollowupRepository } from './incident.followup.repository.js';

export type ReopenRepository = Pick<
  IncidentFollowupRepository,
  'investigation' | 'changeInvestigation'
>;

/** Returns whether the investigation was opened again. */
export async function reopenForFullInvestigation(
  tx: TenantTransaction,
  followup: ReopenRepository,
  { incidentId, incidentClass, now }: { incidentId: string; incidentClass: string; now: Date },
): Promise<boolean> {
  const row = await followup.investigation(tx, incidentId);
  if (row?.level !== 'basic' || !isSerious(incidentClass as IncidentClass)) return false;
  const reopened = await followup.changeInvestigation(tx, row.id, row.rowVersion, {
    level: 'full',
    status: 'in_progress',
    dueOn: addDays(dubaiDateOf(now), INVESTIGATION_DAYS.full),
    submittedAt: null,
    submittedBy: null,
    acceptedAt: null,
    acceptedBy: null,
    updatedAt: now,
  });
  if (!reopened) throw new StaleVersionError(row.rowVersion, row.rowVersion + 1);
  return true;
}
