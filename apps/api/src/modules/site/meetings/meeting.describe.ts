/**
 * The content ports of meetings and series for notifications: shown only while the reader's own
 * seat and grants show the record. No agenda item is ever part of it.
 */
import type { SeatPrincipal } from '../../auth-session/index.js';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { NotificationLocale } from '../../platform/notifications/domain/notification-class.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { mayViewMeetings } from './meeting.access.js';
import { MeetingRepository } from './meeting.repository.js';

const LABELS = {
  meeting: { en: 'Meeting', ar: 'اجتماع' },
  series: { en: 'Meeting series', ar: 'سلسلة اجتماعات' },
} as const;

const CLOCK = {
  en: { format: 'en-GB', zone: 'GST' },
  ar: { format: 'ar-AE-u-nu-latn', zone: 'بتوقيت الخليج' },
} as const;

/** A meeting's time as people on site say it (ADR-0015 D6). */
export function siteTime(at: Date, locale: NotificationLocale): string {
  const { format, zone } = CLOCK[locale];
  const shown = new Intl.DateTimeFormat(format, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Dubai',
  }).format(at);
  return `${shown} (${zone})`;
}

export type PresentMeetingRecord = (
  tx: TenantTransaction,
  projectId: string,
  id: string,
  locale: NotificationLocale,
) => Promise<Omit<RecordPresentation, 'projectName'> | undefined>;

const repository = new MeetingRepository();

/** A field the record has, or no field at all. */
const optional = (field: 'when' | 'place' | 'note', value: string | null) =>
  value === null || value === '' ? {} : { [field]: value };

const titleOf = (
  series: { readonly titleEn: string | null; readonly titleAr: string | null; code: string },
  locale: NotificationLocale,
): string => {
  const [first, second] =
    locale === 'ar' ? [series.titleAr, series.titleEn] : [series.titleEn, series.titleAr];
  return first ?? second ?? series.code;
};

const presentMeeting: PresentMeetingRecord = async (tx, projectId, id, locale) => {
  const meeting = await repository.meeting(tx, projectId, id);
  if (meeting === undefined) return undefined;
  const series = await repository.series(tx, meeting.seriesId);
  if (series === undefined) return undefined;
  return {
    typeLabel: LABELS.meeting[locale],
    reference: meeting.ref,
    title: titleOf(series, locale),
    status: meeting.status,
    dueDate: null,
    deepLink: `/projects/${projectId}/meetings/${meeting.id}`,
    when: siteTime(meeting.scheduledAt, locale),
    ...optional('place', meeting.venueText),
    ...optional('note', meeting.cancelReason),
  };
};

const presentSeries: PresentMeetingRecord = async (tx, projectId, id, locale) => {
  const series = await repository.series(tx, id);
  if (series?.projectId !== projectId) return undefined;
  const next = await repository.nextMeeting(tx, id);
  return {
    typeLabel: LABELS.series[locale],
    reference: series.code,
    title: titleOf(series, locale),
    status: series.status,
    dueDate: null,
    deepLink:
      next === undefined
        ? `/projects/${projectId}/meeting-series/${id}`
        : `/projects/${projectId}/meetings/${next.id}`,
    ...optional('when', next === undefined ? null : siteTime(next.scheduledAt, locale)),
    ...optional('place', next?.venueText ?? series.venueText),
    ...optional('note', series.endReason),
  };
};

/** Describes a record of the meetings family to a reader who may view meetings. */
export function describeWith(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
  present: PresentMeetingRecord,
): DescribeRecords {
  const seatOf = seatReader(logger);

  return async ({ tenantId, userId, organisationId, locale }, refs) => {
    const asked = new Map<string, string[]>();
    for (const { id, projectId } of refs) {
      if (projectId) asked.set(projectId, [...(asked.get(projectId) ?? []), id]);
    }
    const shown = new Map<string, RecordPresentation>();
    if (asked.size === 0) return shown;
    const seats = await database.withTenant(tenantId, async (tx) => {
      const held: { seat: SeatPrincipal; projectId: string; ids: readonly string[] }[] = [];
      for (const [projectId, ids] of asked) {
        const seat = await seatOf(tx, { tenantId, userId, projectId });
        if (seat?.principal.orgId !== organisationId) continue;
        if (mayViewMeetings(seat.principal, projectId)) held.push({ seat, projectId, ids });
      }
      return held;
    });
    for (const { seat, projectId, ids } of seats) {
      await database.withScope(seat.scope, async (tx) => {
        const projectName = await repository.projectName(tx, projectId);
        for (const id of ids) {
          const found = await present(tx, projectId, id, locale);
          if (found !== undefined) shown.set(id, { ...found, projectName });
        }
      });
    }
    return shown;
  };
}

export const describeMeetings = (
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords => describeWith(database, logger, presentMeeting);

export const describeMeetingSeries = (
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords => describeWith(database, logger, presentSeries);
