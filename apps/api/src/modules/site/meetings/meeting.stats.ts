/**
 * W22, meetings and actions: the meetings that name the reader, and the actions their company was
 * given that are not yet accepted. Row security decides which actions exist for the company, and an
 * action is listed only where the reader can also read its meeting: the card links there.
 */
import { type MeetingsWidget, OVERSIGHT_WIDGET_ROWS } from '@pm/contracts';
import { and, asc, eq, gte, inArray, ne } from 'drizzle-orm';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import {
  meetingActions,
  meetingAttendees,
  meetings,
  meetingSeries,
  organisations,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import { scopedWidget } from '../../dashboards/scoped-widget.js';
import type { WidgetProvider } from '../../dashboards/widget-provider.js';

/** Still to be held, or being held. */
const COMING = ['scheduled', 'agenda_issued', 'in_progress'];

interface Reader {
  readonly projectId: string;
  readonly userId: string;
  readonly orgId: string;
  /** The day on site. */
  readonly today: string;
}

/** One row more than a card holds, to say when there is more. */
const ONE_MORE = OVERSIGHT_WIDGET_ROWS + 1;

const coming = (tx: TenantTransaction, { projectId, userId, orgId, today }: Reader) =>
  tx
    .select({
      meetingId: meetings.id,
      titleEn: meetingSeries.titleEn,
      titleAr: meetingSeries.titleAr,
      scheduledAt: meetings.scheduledAt,
      venue: meetings.venueText,
    })
    .from(meetingAttendees)
    .innerJoin(meetings, eq(meetings.id, meetingAttendees.recordId))
    .innerJoin(meetingSeries, eq(meetingSeries.id, meetings.seriesId))
    .where(
      and(
        eq(meetings.projectId, projectId),
        eq(meetingAttendees.userId, userId),
        eq(meetingAttendees.organisationId, orgId),
        gte(meetings.occurrenceDate, today),
        inArray(meetings.status, COMING),
      ),
    )
    .orderBy(asc(meetings.scheduledAt), asc(meetings.id))
    .limit(ONE_MORE);

const unfinished = (tx: TenantTransaction, { projectId }: Reader) =>
  tx
    .select({
      actionId: meetingActions.id,
      meetingId: meetingActions.meetingId,
      reference: meetingActions.ref,
      textEn: meetingActions.textEn,
      textAr: meetingActions.textAr,
      companyName: organisations.legalNameEn,
      companyNameAr: organisations.legalNameAr,
      dueOn: meetingActions.dueOn,
      status: meetingActions.status,
    })
    .from(meetingActions)
    .innerJoin(organisations, eq(organisations.id, meetingActions.assigneeOrgId))
    // A company may be granted an action and not its meeting: the client, who was not invited.
    .innerJoin(meetings, eq(meetings.id, meetingActions.meetingId))
    .where(and(eq(meetingActions.projectId, projectId), ne(meetingActions.status, 'accepted')))
    .orderBy(asc(meetingActions.dueOn), asc(meetingActions.ref))
    .limit(ONE_MORE);

async function read(tx: TenantTransaction, reader: Reader): Promise<MeetingsWidget> {
  const meetingRows = await coming(tx, reader);
  const actionRows = await unfinished(tx, reader);
  const linkTo = (meetingId: string) => `/projects/${reader.projectId}/meetings/${meetingId}`;
  return {
    meetings: meetingRows.slice(0, OVERSIGHT_WIDGET_ROWS).map((row) => ({
      ...row,
      scheduledAt: row.scheduledAt.toISOString(),
      link: linkTo(row.meetingId),
    })),
    actions: actionRows.slice(0, OVERSIGHT_WIDGET_ROWS).map(({ meetingId, status, ...row }) => ({
      ...row,
      // Reported done is the checking company's turn, not a late action.
      overdue: status !== 'reported_done' && row.dueOn < reader.today,
      link: linkTo(meetingId),
    })),
    hasMoreMeetings: meetingRows.length > OVERSIGHT_WIDGET_ROWS,
    hasMoreActions: actionRows.length > OVERSIGHT_WIDGET_ROWS,
  };
}

export function meetingsWidget(database: ScopedDatabase, clock: Clock): WidgetProvider {
  return scopedWidget('W22', database, (tx, { principal, projectId }) =>
    read(tx, {
      projectId,
      userId: principal.userId,
      orgId: principal.orgId,
      today: dubaiDateOf(clock.now()),
    }),
  );
}
