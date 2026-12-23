import { Card } from '../../../../components/ui/card';
import { Figures, RecordLink, ShowcaseHeader } from '../../ui';
import { useNames, useSafety } from '../data';
import { daysWithoutLostTime, inSeason, permitClock, permitsToday } from '../model';
import { Pill, Section, useSiteMinute, useWords } from '../shared';
import { uaeToday } from '../../seed';
import { TodayPermits } from './permits';

export function SafetyOverviewScreen() {
  const words = useWords();
  const names = useNames();
  const { records, permits, observations, incidents, toolbox_talks: talks } = useSafety();
  const { word, text, date, number } = words;
  const today = permitsToday(permits);
  const minute = useSiteMinute();
  // Only a permit whose hours are running now counts as in force.
  const running = today.filter((each) => permitClock(each, minute).state === 'running');
  // A suspension is news only until the permit's hours are over.
  const suspended = today.filter(
    (each) => each.status === 'suspended' && permitClock(each, minute).state !== 'ended',
  ).length;
  const openObservations = observations.filter((each) => each.status !== 'closed');
  const week = talks.filter((each) => each.day > -7 && each.day <= 0);
  const { midday } = records;
  const dayName = (monthDay: string) =>
    new Intl.DateTimeFormat(words.format.locale, {
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    }).format(new Date(`2000-${monthDay}T00:00:00Z`));
  const isSeason = inSeason(uaeToday(), midday.window_start, midday.window_end);

  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader title={word('safety.title')} description={word('safety.description')} />
      <Figures
        tiles={[
          {
            label: word('safety.daysWithout'),
            value: number(daysWithoutLostTime(records.last_lost_time_day)),
            unit: word('safety.hoursNote', {
              count: records.hours_since_lost_time,
              number: number(records.hours_since_lost_time),
            }),
          },
          {
            label: word('safety.permitsToday'),
            value: number(running.filter((each) => each.status === 'active').length),
            ...(suspended > 0 && {
              unit: word('safety.suspendedNote', { count: suspended, number: number(suspended) }),
            }),
          },
          {
            label: word('safety.openObservations'),
            value: number(openObservations.length),
            unit: word('safety.highNote', {
              count: openObservations.filter((each) => each.risk === 'high').length,
              number: number(openObservations.filter((each) => each.risk === 'high').length),
            }),
          },
          {
            label: word('safety.talksWeek'),
            value: number(week.reduce((sum, each) => sum + each.attendees, 0)),
            unit: word('safety.talksNote', { count: week.length, number: number(week.length) }),
          },
        ]}
      />
      <Section title={word('safety.today')}>
        <TodayPermits permits={permits} />
      </Section>
      <div className="grid gap-5 xl:grid-cols-2">
        <Card title={word('safety.midday')}>
          <p className="font-medium">
            {word('safety.middayRule', {
              from: midday.ban_start,
              to: midday.ban_end,
              start: dayName(midday.window_start),
              end: dayName(midday.window_end),
            })}
          </p>
          {!isSeason && <p>{word('safety.middayOff', { start: dayName(midday.window_start) })}</p>}
          <p>
            {word('safety.middayLast', {
              days: number(midday.days_checked),
              alerts: number(midday.alerts),
            })}{' '}
            {word('safety.middayExemptions', { count: midday.exemptions })}
          </p>
          <p className="text-sm text-text-muted">
            {word('safety.middayExemption', { reason: text(midday, 'exemption_reason') })}
          </p>
        </Card>
        <Card title={word('safety.recentIncidents')}>
          <ul className="flex flex-col gap-3">
            {incidents.map((each) => (
              <li key={each.id} className="flex flex-col items-start gap-1">
                <RecordLink to={`quality-safety/incidents/${each.id}`}>
                  {text(each, 'title')}
                </RecordLink>
                <span className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
                  <Pill group="incidentClass" value={each.class} tone="warning" />
                  {date(each.day)} · {names.company(each.company)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
