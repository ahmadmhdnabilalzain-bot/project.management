import type { MeetingListItem } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { MeetingStatusBadge, useCompanyName, useLocalTitle } from './meeting-text';
import { MEETING_PATH } from './paths';

/** Meetings as a diary: a month heading, then each meeting beside its day. */
export function Schedule({
  projectId,
  items,
}: {
  readonly projectId: string;
  readonly items: readonly MeetingListItem[];
}) {
  const { t } = useTranslation('meetings');
  const format = useFormatters();
  const titleOf = useLocalTitle();
  const companyName = useCompanyName();
  // The server lists oldest first, so a month's meetings stand together.
  const months = new Map<string, MeetingListItem[]>();
  for (const item of items) {
    const month = format.dateParts(new Date(item.scheduledAt), { month: 'long', year: 'numeric' });
    months.set(month, [...(months.get(month) ?? []), item]);
  }

  return (
    <div className="flex flex-col gap-6" aria-label={t('listLabel')} role="group">
      {[...months].map(([month, meetings]) => (
        <section key={month}>
          <h2 className="mb-2 text-sm font-semibold text-text-muted">{month}</h2>
          <ul className="overflow-hidden rounded-card border border-card-line bg-surface">
            {meetings.map((meeting) => {
              const at = new Date(meeting.scheduledAt);
              const isOff = meeting.status === 'cancelled';
              return (
                <li key={meeting.id} className="border-b border-divider last:border-b-0">
                  <Link
                    to={MEETING_PATH}
                    params={{ projectId, meetingId: meeting.id }}
                    className="flex gap-4 p-3 hover:bg-raised focus-visible:-outline-offset-2 md:px-4"
                  >
                    <span className="flex w-14 shrink-0 flex-col items-center border-e border-divider pe-3">
                      <span className="text-2xl leading-tight font-semibold">
                        {format.dateParts(at, { day: 'numeric' })}
                      </span>
                      <span className="text-xs text-text-muted">
                        {format.dateParts(at, { weekday: 'short' })}
                      </span>
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex flex-wrap items-center justify-between gap-2">
                        <span className={`font-medium ${isOff ? 'line-through' : ''}`}>
                          <bdi>{titleOf(meeting)}</bdi>
                        </span>
                        <MeetingStatusBadge status={meeting.status} />
                      </span>
                      <span className="flex flex-wrap gap-x-3 text-sm text-text-muted">
                        <span>{format.time(at)}</span>
                        {meeting.venueText && <bdi>{meeting.venueText}</bdi>}
                        <bdi dir="ltr">{meeting.ref}</bdi>
                      </span>
                      <span className="text-sm text-text-muted">
                        {t('chairedBy', { company: companyName(meeting.chairName) })}
                      </span>
                      {meeting.nonWorkingDay && !isOff && (
                        <span>
                          <Badge tone="warning">
                            {t(meeting.needsMove ? 'needsMove' : 'dayOff')}
                          </Badge>
                        </span>
                      )}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
