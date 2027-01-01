/** W05, open requests for information, on the register's own view rule (design §2.3). */
import { and, eq, inArray } from 'drizzle-orm';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { locationNodes, rfis } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { WidgetProvider } from '../../dashboards/widget-provider.js';
import { scopedWidget } from '../../dashboards/scoped-widget.js';
import { figuresOf } from '../../dashboards/register-figures.js';
import { rfiAccess } from './rfi.access.js';

/** Sent and not yet closed or voided. */
const OPEN_STATES = ['open', 'clarification_requested', 'answered'] as const;

/** Only what the view rule and the figures read, of every open request of the project. */
const openRequests = (tx: TenantTransaction, projectId: string) =>
  tx
    .select({
      id: rfis.id,
      state: rfis.state,
      dueOn: rfis.dueOn,
      ownerOrgId: rfis.ownerOrgId,
      addressedOrgId: rfis.addressedOrgId,
      createdBy: rfis.createdBy,
      disciplineCode: rfis.disciplineCode,
      locationPath: locationNodes.path,
    })
    .from(rfis)
    .leftJoin(locationNodes, eq(locationNodes.id, rfis.locationNodeId))
    .where(and(eq(rfis.projectId, projectId), inArray(rfis.state, [...OPEN_STATES])));

export function rfiStatusWidget(database: ScopedDatabase, clock: Clock): WidgetProvider {
  return scopedWidget('W05', database, async (tx, { principal, projectId }) => {
    const access = rfiAccess(principal, projectId);
    const rows = (await openRequests(tx, projectId)).filter((row) => access.mayView(row));
    const today = dubaiDateOf(clock.now());
    return figuresOf(rows, () => true, {
      awaitingAnswer: (row) => row.state === 'open',
      clarification: (row) => row.state === 'clarification_requested',
      answered: (row) => row.state === 'answered',
      // As the register filters it: unanswered after the day it was due.
      overdue: (row) => row.state === 'open' && row.dueOn !== null && row.dueOn < today,
    });
  });
}
