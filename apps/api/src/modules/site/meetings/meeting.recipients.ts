/**
 * Who hears of a meeting (design 03 section 7.4): the invited people, never the one who acted, and
 * for a company with no login those of the main contractor that keeps it (L-061) who may look after
 * a meeting, the rule blockers follow. Whether each person may
 * still see the record is asked again by the planner. An event that was overtaken tells nobody.
 */
import { meetingChangedV1, meetingSeriesEndedV1, meetingSeriesInvitedV1 } from '@pm/contracts';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ConsumedEvent } from '../../../platform/events/consumers/handler.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { actingMainContractor } from '../../../platform/parties/acting-main-contractor.js';
import type {
  NotificationRecipient,
  RecipientResolver,
} from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { mayLookAfterMeetings, mayViewMeetings } from './meeting.access.js';
import { MeetingRepository } from './meeting.repository.js';

/** A company, or one person of it. */
interface Invited {
  readonly organisationId: string;
  readonly userId: string | null;
}

/** Who to look for, and what their own role must hold to be told. */
interface Wanted extends Invited {
  readonly may: typeof mayViewMeetings;
}

/** The invited, read from the record as the company that acted reads it. Empty when overtaken. */
type ReadInvited = (
  tx: TenantTransaction,
  event: ConsumedEvent,
) => Promise<{ readonly invited: readonly Invited[]; readonly chairOrgId: string } | undefined>;

const repository = new MeetingRepository();

function actingOrgOf(event: ConsumedEvent): string {
  const { acting_org_id: id } = event.payload as { readonly acting_org_id?: unknown };
  if (typeof id !== 'string') throw new Error('A meeting event names no acting company.');
  return id;
}

function peopleOf(database: ScopedDatabase, logger: Pick<EventLogger, 'warn'>, read: ReadInvited) {
  const seatOf = seatReader(logger);

  const resolve: RecipientResolver = async ({ tx, event }) => {
    const { tenantId, projectId, actor } = event.envelope;
    if (projectId === null) throw new Error('A meeting event names no project.');
    // Meetings are reached by record grants, so they are read in the scope of a company that
    // holds them. The delivery's own transaction is bound to no company.
    const scope = { tenantId, projectId, partyOrgId: actingOrgOf(event) };
    const found = await database.withScope(scope, (scoped) => read(scoped, event));
    if (found === undefined) return [];
    const orgIds = [...new Set(found.invited.map((invitee) => invitee.organisationId))];
    const keptElsewhere = await repository.recordOnly(tx, projectId, orgIds);
    const keeper =
      keptElsewhere.size === 0
        ? undefined
        : await actingMainContractor(tx, projectId, found.chairOrgId);
    const wanted: Wanted[] = found.invited.flatMap((invitee) => {
      if (!keptElsewhere.has(invitee.organisationId)) {
        return [{ ...invitee, may: mayViewMeetings }];
      }
      return keeper == null
        ? []
        : [{ organisationId: keeper, userId: null, may: mayLookAfterMeetings }];
    });
    const told = new Map<string, NotificationRecipient>();
    // In turn: the delivery holds one connection.
    for (const { organisationId, userId, may } of wanted) {
      const users =
        userId === null ? await repository.seatedUsers(tx, projectId, organisationId) : [userId];
      for (const user of users) {
        if (user === actor.id || told.has(user)) continue;
        const seat = await seatOf(tx, { tenantId, userId: user, projectId });
        if (seat?.principal.orgId !== organisationId) continue;
        if (may(seat.principal, projectId)) {
          told.set(user, { userId: user, organisationId });
        }
      }
    }
    return [...told.values()];
  };
  return resolve;
}

export function meetingAudiences(database: ScopedDatabase, logger: Pick<EventLogger, 'warn'>) {
  const invitedToSeries =
    (status: 'active' | 'ended', seriesId: (event: ConsumedEvent) => string): ReadInvited =>
    async (tx, event) => {
      const series = await repository.series(tx, seriesId(event));
      if (series?.status !== status) return undefined;
      const invited = await repository.invitees(tx, series.id);
      return { invited, chairOrgId: await repository.chairOfSeries(tx, series) };
    };

  const invitedToMeeting: ReadInvited = async (tx, event) => {
    const { projectId } = event.envelope;
    const change = meetingChangedV1.payload.parse(event.payload);
    const meeting = await repository.meeting(tx, projectId ?? '', change.meeting_id);
    if (meeting === undefined) return undefined;
    const current = {
      rescheduled:
        (meeting.status === 'scheduled' || meeting.status === 'agenda_issued') &&
        meeting.scheduledAt.toISOString() === change.scheduled_at,
      agenda_issued: meeting.status === 'agenda_issued',
      cancelled: meeting.status === 'cancelled',
    }[change.change];
    if (!current) return undefined;
    const invited = await repository.attendees(tx, meeting.id);
    return {
      invited,
      chairOrgId: meeting.chairOrgId,
    };
  };

  return {
    series: peopleOf(
      database,
      logger,
      invitedToSeries('active', (e) => meetingSeriesInvitedV1.payload.parse(e.payload).series_id),
    ),
    endedSeries: peopleOf(
      database,
      logger,
      invitedToSeries('ended', (e) => meetingSeriesEndedV1.payload.parse(e.payload).series_id),
    ),
    meeting: peopleOf(database, logger, invitedToMeeting),
  };
}
