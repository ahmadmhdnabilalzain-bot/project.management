/** The weekly meetings and the minutes of each, every request with its action beside it. */
import { Card } from '../../../components/ui/card';
import { withNamespace } from '../../../i18n/lazy-namespace';
import type { PageProps } from '../define-area';
import { Facts, RecordLink, Register, ShowcaseHeader, StatusPill } from '../ui';
import { ActionPill, useActions, useWords } from './common';
import { useOperations, useOwn } from './data';
import { communicationStrings } from './locales';
import { carriedOver, type Action } from './model';

/** Who, what, by when, checked when and by whom, the state and the evidence. */
function ActionLine({ action }: { readonly action: Action }) {
  const { t, day, weekday, person, pick } = useWords();
  const picture = action.steps.some((s) => s.picture);
  return (
    <div className="flex flex-col gap-1 rounded-control border border-card-line bg-surface-2 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          <RecordLink to={`communication/actions/${action.code}`}>{action.code}</RecordLink>{' '}
          {pick(action.title, action.titleAr)}
        </span>
        <ActionPill state={action.state} />
      </div>
      <p className="text-text-muted">
        {`${t('owner')}: ${person(action.owner)} · ${t('due')}: ${weekday(action.dueDay)} ${day(action.dueDay)}`}
        {action.checked
          ? ` · ${t('checkedBy', { day: `${weekday(action.checked.day)} ${day(action.checked.day)}`, who: person(action.checked.by) })}`
          : action.checker && action.checkDay !== null && action.checkDay >= 0
            ? ` · ${t('toCheck', { day: `${weekday(action.checkDay)} ${day(action.checkDay)}` })}`
            : ''}
      </p>
      {picture && (
        <p>
          <RecordLink to={`communication/actions/${action.code}`}>{t('seeEvidence')}</RecordLink>
        </p>
      )}
    </div>
  );
}

function Minutes({ meetingId }: { readonly meetingId: string }) {
  const { t, day, weekday, person, pick } = useWords();
  const { meetings } = useOperations();
  const minutes = useOwn().provisional_minutes.find((m) => m.meeting === meetingId);
  const actions = useActions();
  const meeting = meetings.find((m) => m.id === meetingId);
  if (!meeting) return null;
  const own = actions.filter((a) => a.meeting === meetingId);
  const carried = carriedOver(actions, meetings, meetingId);
  const when = meeting.held_day ?? meeting.scheduled_day;
  const title = pick(meeting.title, meeting.title_ar);
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader
        title={title}
        subtitle={
          <StatusPill tone={minutes ? 'success' : 'info'}>
            {minutes ? t('minutesIssued') : t('comingMeeting')}
          </StatusPill>
        }
        breadcrumbs={[{ label: t('minutes') }, { label: meeting.number }]}
      />
      <Facts
        facts={[
          { label: t('number'), value: meeting.number },
          { label: t('date'), value: `${weekday(when)} ${day(when)}` },
          { label: t('place'), value: minutes ? pick(minutes.place, minutes.place_ar) : '—' },
          { label: t('chair'), value: person(meeting.chair) },
          { label: t('attendees'), value: meeting.attendees.map((id) => person(id)).join(' · ') },
        ]}
      />
      {minutes?.items.map((item, index) => (
        <Card
          key={item.heading}
          title={`${String(index + 1)}. ${pick(item.heading, item.heading_ar)}`}
        >
          <div className="flex flex-col gap-2">
            <p>{pick(item.discussion, item.discussion_ar)}</p>
            {item.decision && (
              <p className="font-medium">
                {`${t('decision')}: ${pick(item.decision, item.decision_ar)}`}
              </p>
            )}
            {own
              .filter((a) => a.item === index)
              .map((a) => (
                <ActionLine key={a.code} action={a} />
              ))}
          </div>
        </Card>
      ))}
      {own.some((a) => a.item === null) && (
        <Card title={t('otherActions')}>
          <div className="flex flex-col gap-2">
            {own
              .filter((a) => a.item === null)
              .map((a) => (
                <ActionLine key={a.code} action={a} />
              ))}
          </div>
        </Card>
      )}
      {carried.length > 0 && (
        <Card title={t('carriedOver')}>
          <ul className="flex flex-col gap-2">
            {carried.map(({ action, age }) => (
              <li key={action.code} className="flex flex-col gap-1">
                <span className="text-sm text-text-muted">{t('age', { count: age })}</span>
                <ActionLine action={action} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function MeetingList() {
  const { t, day, person, pick, format } = useWords();
  const { meetings } = useOperations();
  const actions = useActions();
  const rows = [...meetings].sort((a, b) => b.scheduled_day - a.scheduled_day);
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('minutes')} description={t('minutesHint')} />
      <Register
        caption={t('minutes')}
        rows={rows}
        getRowId={(m) => m.id}
        searchText={(m) => `${m.number} ${m.title} ${m.title_ar ?? ''}`}
        filters={[
          {
            key: 'status',
            label: t('status'),
            options: [
              { value: 'held', label: t('held') },
              { value: 'scheduled', label: t('comingMeeting') },
            ],
            valueOf: (m) => m.status,
          },
        ]}
        columns={[
          {
            key: 'title',
            header: t('meeting'),
            cell: (m) => (
              <RecordLink to={`communication/minutes/${m.id}`}>
                {pick(m.title, m.title_ar)}
              </RecordLink>
            ),
          },
          {
            key: 'date',
            header: t('date'),
            cell: (m) => day(m.held_day ?? m.scheduled_day),
            sortBy: (m) => m.scheduled_day,
          },
          { key: 'chair', header: t('chair'), cell: (m) => person(m.chair) },
          {
            key: 'open',
            header: t('notDoneActions'),
            align: 'end',
            cell: (m) =>
              format.number(
                actions.filter(
                  (a) => a.meeting === m.id && a.state !== 'accepted' && a.state !== 'done',
                ).length,
              ),
          },
        ]}
      />
    </div>
  );
}

function Page({ recordId }: PageProps) {
  return recordId ? <Minutes meetingId={recordId} /> : <MeetingList />;
}

export const MinutesPage = withNamespace('showcase-communication', communicationStrings, Page);
