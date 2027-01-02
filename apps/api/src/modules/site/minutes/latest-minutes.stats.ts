/**
 * W43, the latest weekly minutes (design 03 §2.7a): the issued version of the meeting held last
 * that the reader's company was given, how many of its decisions that company can read, and the
 * actions of it that are not yet accepted. Row security decides all three. A company may be given
 * minutes of a meeting it cannot open, the client above all, so a link is offered only where the
 * meeting can be read.
 */
import { type LatestMinutesWidget, OVERSIGHT_WIDGET_ROWS } from '@pm/contracts';
import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import {
  meetingActions,
  meetingMinuteItems,
  meetingMinutes,
  meetings,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import { scopedWidget } from '../../dashboards/scoped-widget.js';
import type { WidgetProvider } from '../../dashboards/widget-provider.js';
import { actionOf, actionRows } from '../meetings/action-rows.js';

const NOTHING: LatestMinutesWidget = { minutes: null, actions: [], hasMoreActions: false };

async function lastHeld(tx: TenantTransaction, projectId: string) {
  const [row] = await tx
    .select({
      id: meetingMinutes.id,
      meetingId: meetingMinutes.meetingId,
      reference: meetingMinutes.meetingRef,
      titleEn: meetingMinutes.titleEn,
      titleAr: meetingMinutes.titleAr,
      heldOn: meetingMinutes.heldOn,
      versionNo: meetingMinutes.versionNo,
      status: meetingMinutes.status,
    })
    .from(meetingMinutes)
    .where(eq(meetingMinutes.projectId, projectId))
    .orderBy(desc(meetingMinutes.heldOn), desc(meetingMinutes.issuedAt), desc(meetingMinutes.id))
    .limit(1);
  return row;
}

const openActionsOf = (tx: TenantTransaction, ids: readonly string[]) =>
  actionRows(tx)
    .where(and(inArray(meetingActions.id, [...ids]), ne(meetingActions.status, 'accepted')))
    .orderBy(asc(meetingActions.dueOn), asc(meetingActions.ref))
    .limit(OVERSIGHT_WIDGET_ROWS + 1);

/** Which of these meetings the reader can open. An action may be older than the minutes. */
async function readable(tx: TenantTransaction, ids: readonly string[]) {
  const rows = await tx
    .select({ id: meetings.id })
    .from(meetings)
    .where(inArray(meetings.id, [...ids]));
  return new Set(rows.map((row) => row.id));
}

async function read(
  tx: TenantTransaction,
  projectId: string,
  today: string,
): Promise<LatestMinutesWidget> {
  const found = await lastHeld(tx, projectId);
  if (found === undefined) return NOTHING;
  const items = await tx
    .select({ kind: meetingMinuteItems.kind, actionId: meetingMinuteItems.actionId })
    .from(meetingMinuteItems)
    .where(eq(meetingMinuteItems.minutesId, found.id));
  // A version none of whose items the reader was given is not shown at all.
  if (items.length === 0) return NOTHING;
  const actionIds = items.flatMap((item) => (item.actionId === null ? [] : [item.actionId]));
  const open = await openActionsOf(tx, actionIds);
  const opens = await readable(tx, [found.meetingId, ...open.map((row) => row.meetingId)]);
  const linkTo = (meetingId: string) =>
    opens.has(meetingId) ? `/projects/${projectId}/meetings/${meetingId}` : null;
  const { id: _id, status, ...minutes } = found;
  return {
    minutes: {
      ...minutes,
      status: status as 'issued_for_comment',
      decisions: items.filter((item) => item.kind === 'decision').length,
      link: linkTo(found.meetingId),
    },
    actions: open
      .slice(0, OVERSIGHT_WIDGET_ROWS)
      .map((row) => actionOf(row, today, linkTo(row.meetingId))),
    hasMoreActions: open.length > OVERSIGHT_WIDGET_ROWS,
  };
}

export function latestMinutesWidget(database: ScopedDatabase, clock: Clock): WidgetProvider {
  return scopedWidget('W43', database, (tx, { projectId }) =>
    read(tx, projectId, dubaiDateOf(clock.now())),
  );
}
