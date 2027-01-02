/**
 * The actions of meetings in My Work (ledger L-083): the company asked sees what it has to do, the
 * checking company sees what was reported done, or whose day of the check has come.
 */
import type { Principal } from '@pm/policy';
import {
  and,
  eq,
  getTableColumns,
  inArray,
  isNull,
  lte,
  ne,
  not,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { meetingActions, recordPartyGrant } from '../../../platform/database/schema/index.js';
import { exactInstant } from '../../../platform/http/cursor/instant-position.js';
import { dueAtEndOfDay, placedWithin } from '../../platform/notifications/my-work/due-day.js';
import type { WorkCandidate, WorkQuery, WorkSource } from '../../platform/notifications/ports.js';
import { siteDate } from '../weather/weather-days.js';
import { checksFor, mayDecideActions, mayReportActions, reportsFor } from './actions.access.js';
import { ActionsRepository, isSeated } from './actions.repository.js';
import { selfCheckOf } from './self-check.js';

/** A suspension takes the right to act, not to read: what waits stays in sight (RULINGS §31). */
const asActive = ({ suspended: _suspended, ...principal }: Principal): Principal => principal;

const actions = new ActionsRepository();
const WITH_RESPONSIBLE = ['open', 'sent_back'];

type Side = 'do' | 'check';

/** The rows that wait for one side of the company, and the day each is due for it. */
function waitingFor(side: Side, { orgId, userId }: Principal, today: string): SQL | undefined {
  if (side === 'do') {
    return and(
      eq(meetingActions.assigneeOrgId, orgId),
      inArray(meetingActions.status, WITH_RESPONSIBLE),
    );
  }
  return and(
    eq(meetingActions.checkOrgId, orgId),
    // A named checker is waited for alone, as long as they are on the project.
    or(
      isNull(meetingActions.checkerUserId),
      eq(meetingActions.checkerUserId, userId),
      not(isSeated(orgId, meetingActions.checkerUserId)),
    ),
    or(
      eq(meetingActions.status, 'reported_done'),
      and(
        inArray(meetingActions.status, WITH_RESPONSIBLE),
        lte(meetingActions.checkOn, today),
        // A company that checks itself sees the action once, as something to do.
        ne(meetingActions.assigneeOrgId, orgId),
      ),
    ),
  );
}

export const meetingActionWork: WorkSource = {
  recordType: 'meeting_action',

  async waiting(tx, { principal, scope }, query: WorkQuery) {
    const projectId = scope.projectId ?? '';
    const person = asActive(principal);
    const sides: Side[] = [
      ...(mayReportActions(person, projectId) ? (['do'] as const) : []),
      ...(mayDecideActions(person, projectId) ? (['check'] as const) : []),
    ];
    const today = siteDate(new Date(), 'Asia/Dubai');
    const found: WorkCandidate[] = [];
    for (const side of sides) {
      const day = side === 'do' ? meetingActions.dueOn : meetingActions.checkOn;
      const rows = await tx
        .select({
          ...getTableColumns(meetingActions),
          since: exactInstant(meetingActions.updatedAt),
        })
        .from(recordPartyGrant)
        .innerJoin(
          meetingActions,
          and(
            eq(recordPartyGrant.tenantId, meetingActions.tenantId),
            eq(recordPartyGrant.recordType, 'meeting_action'),
            eq(recordPartyGrant.recordId, meetingActions.id),
            eq(recordPartyGrant.orgId, principal.orgId),
          ),
        )
        .where(
          and(
            eq(meetingActions.projectId, projectId),
            waitingFor(side, principal, today),
            placedWithin(day, meetingActions.id, query),
          ),
        )
        .orderBy(sql`${day} asc`, meetingActions.id)
        .limit(query.limit);
      // In turn: the reader holds one connection.
      for (const row of rows) {
        const own =
          side === 'check'
            ? await selfCheckOf(tx, actions, principal, row)
            : { leftToAColleague: false };
        found.push({
          id: row.id,
          projectId,
          recordType: 'meeting_action',
          recordId: row.id,
          kind: side === 'do' ? ('actionDo' as const) : ('actionCheck' as const),
          dueAt: dueAtEndOfDay(side === 'do' ? row.dueOn : row.checkOn),
          createdAt: row.since,
          actionable:
            !own.leftToAColleague &&
            (side === 'do' ? reportsFor : checksFor)(person, projectId, row),
        });
      }
    }
    return found
      .sort((a, b) => `${a.dueAt} ${a.id}`.localeCompare(`${b.dueAt} ${b.id}`))
      .slice(0, query.limit);
  },
};
