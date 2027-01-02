/**
 * The actions of meetings in My Work (ledger L-083): the company asked sees what it has to do, the
 * checking company sees what was reported done, or whose day of the check has come.
 */
import type { Principal } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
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
import type {
  HeldCandidate,
  WorkCandidate,
  WorkQuery,
  WorkSource,
} from '../../platform/notifications/ports.js';
import { siteDate } from '../weather/weather-days.js';
import { checksFor, mayDecideActions, mayReportActions, reportsFor } from './actions.access.js';
import { ActionsRepository, isSeated } from './actions.repository.js';
import { colleagueLookup, selfCheckOf } from './self-check.js';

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

/** The project's actions the reader's company was given, one page from the cursor on. */
const givenTo = (
  tx: TenantTransaction,
  reader: { readonly projectId: string; readonly orgId: string },
  where: SQL | undefined,
  day: typeof meetingActions.dueOn | typeof meetingActions.checkOn,
  query: WorkQuery,
) =>
  tx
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
        eq(recordPartyGrant.orgId, reader.orgId),
      ),
    )
    .where(
      and(
        eq(meetingActions.projectId, reader.projectId),
        where,
        placedWithin(day, meetingActions.id, query),
      ),
    )
    .orderBy(sql`${day} asc`, meetingActions.id)
    .limit(query.limit);

const itemOf = (row: Awaited<ReturnType<typeof givenTo>>[number], side: Side) => ({
  id: row.id,
  projectId: row.projectId,
  recordType: 'meeting_action' as const,
  recordId: row.id,
  kind: side === 'do' ? ('actionDo' as const) : ('actionCheck' as const),
  dueAt: dueAtEndOfDay(side === 'do' ? row.dueOn : row.checkOn),
  createdAt: row.since,
});

const inDueOrder = <T extends { readonly dueAt: string | null; readonly id: string }>(
  found: T[],
): T[] => found.sort((a, b) => `${a.dueAt} ${a.id}`.localeCompare(`${b.dueAt} ${b.id}`));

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
    const mayAColleague = colleagueLookup(tx, actions, principal);
    for (const side of sides) {
      const day = side === 'do' ? meetingActions.dueOn : meetingActions.checkOn;
      const where = waitingFor(side, principal, today);
      const rows = await givenTo(tx, { projectId, orgId: principal.orgId }, where, day, query);
      // In turn: the reader holds one connection.
      for (const row of rows) {
        const own =
          side === 'check'
            ? await selfCheckOf(tx, actions, principal, row, mayAColleague)
            : { leftToAColleague: false };
        found.push({
          ...itemOf(row, side),
          actionable:
            !own.leftToAColleague &&
            (side === 'do' ? reportsFor : checksFor)(person, projectId, row),
        });
      }
    }
    return inDueOrder(found).slice(0, query.limit);
  },

  /**
   * The ball is with the company asked until it reports done, then with the checking company. A day
   * of check that has passed reminds the checker in My Work and does not move the ball.
   */
  async held(tx, { principal, scope }, query: WorkQuery) {
    const reader = { projectId: scope.projectId ?? '', orgId: principal.orgId };
    const found: HeldCandidate[] = [];
    for (const side of ['do', 'check'] as const) {
      const day = side === 'do' ? meetingActions.dueOn : meetingActions.checkOn;
      const where =
        side === 'do'
          ? inArray(meetingActions.status, WITH_RESPONSIBLE)
          : eq(meetingActions.status, 'reported_done');
      for (const row of await givenTo(tx, reader, where, day, query)) {
        const holder = side === 'do' ? row.assigneeOrgId : row.checkOrgId;
        found.push({ ...itemOf(row, side), holderOrgIds: [holder] });
      }
    }
    return inDueOrder(found).slice(0, query.limit);
  },
};
