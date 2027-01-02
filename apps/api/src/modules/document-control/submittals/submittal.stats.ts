/** W06, where the submittals stand, on the register's own view rule (design §2.3). */
import type { SubmittalState } from '@pm/contracts';
import { and, desc, eq, isNull, ne } from 'drizzle-orm';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import {
  locationNodes,
  submittalRevisions,
  submittals,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { WidgetProvider } from '../../dashboards/widget-provider.js';
import { scopedWidget } from '../../dashboards/scoped-widget.js';
import { figuresOf } from '../../dashboards/register-figures.js';
import { submittalAccess } from './submittal.access.js';
import { stateSeen } from './submittal.repository.js';

/** Only what the view rule and the figures read, of each submittal's newest readable revision. */
function standing(tx: TenantTransaction, projectId: string) {
  const latest = tx
    .selectDistinctOn([submittalRevisions.submittalId])
    .from(submittalRevisions)
    .where(
      and(eq(submittalRevisions.projectId, projectId), ne(submittalRevisions.state, 'discarded')),
    )
    .orderBy(submittalRevisions.submittalId, desc(submittalRevisions.revisionNo))
    .as('latest');
  return tx
    .select({
      id: submittals.id,
      ownerOrgId: submittals.ownerOrgId,
      createdBy: submittals.createdBy,
      state: stateSeen(latest.state, latest.createdAt).mapWith(String),
      reviewDueOn: latest.reviewDueOn,
      disciplineCode: latest.disciplineCode,
      locationPath: locationNodes.path,
    })
    .from(submittals)
    .innerJoin(latest, eq(latest.submittalId, submittals.id))
    .leftJoin(locationNodes, eq(locationNodes.id, latest.locationNodeId))
    .where(and(eq(submittals.projectId, projectId), isNull(submittals.deletedAt)));
}

const among =
  (...states: readonly SubmittalState[]) =>
  (row: { readonly state: string }): boolean =>
    (states as readonly string[]).includes(row.state);

const inReview = among('submitted', 'in_review');

export function submittalStatusWidget(database: ScopedDatabase, clock: Clock): WidgetProvider {
  return scopedWidget('W06', database, async (tx, { principal, projectId }) => {
    const access = submittalAccess(principal, projectId);
    const rows = (await standing(tx, projectId)).filter((row) => access.mayView(row));
    const today = dubaiDateOf(clock.now());
    return figuresOf(rows, inReview, {
      sentBack: among('returned', 'rejected'),
      approved: among('approved', 'approved_with_comments'),
      reviewLate: (row) => inReview(row) && row.reviewDueOn !== null && row.reviewDueOn < today,
    });
  });
}
