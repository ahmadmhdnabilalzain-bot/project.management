import { Card } from '../../../../components/ui/card';
import type { PageProps } from '../../define-area';
import { Facts, ShowcaseHeader, Timeline } from '../../ui';
import { useNames, useSafety } from '../data';
import { Pill, Section, useWords } from '../shared';
import { Missing, RecordHeader, reference } from './common';

export function IncidentsScreen({ recordId }: PageProps) {
  const words = useWords();
  const names = useNames();
  const { incidents } = useSafety();
  const { word, text, date } = words;
  const pageTitle = word('incident.title');
  const record = incidents.find((each) => each.id === recordId);

  if (recordId !== undefined && !record) return <Missing />;
  if (record) {
    return (
      <div className="flex flex-col gap-5">
        <RecordHeader
          page="incidents"
          pageTitle={pageTitle}
          title={text(record, 'title')}
          reference={record.ref}
          pills={
            <>
              <Pill group="incidentClass" value={record.class} tone="warning" />
              <Pill group="incidentStatus" value={record.status} />
            </>
          }
        />
        <Facts
          facts={[
            { label: word('field.date'), value: date(record.day) },
            { label: word('field.time'), value: <span dir="ltr">{record.time}</span> },
            {
              label: word('field.location'),
              value: words.place(record.floor, text(record, 'zone')),
            },
            { label: word('field.company'), value: names.company(record.company) },
            {
              label: word('field.potential'),
              value: word(`severity.${record.potential_severity}`),
            },
          ]}
        />
        <Section title={word('incident.summary')}>
          <p className="max-w-prose">{text(record, 'summary')}</p>
        </Section>
        <Section title={word('incident.actions')}>
          <Timeline
            steps={record.actions.map((action, index) => ({
              id: String(index),
              when:
                action.done_day === null
                  ? word('incident.dueOn', { date: date(action.due_day) })
                  : word('incident.done', { date: date(action.done_day) }),
              title: text(action, 'text'),
              note: `${word(`actionType.${action.type}`)} · ${names.company(action.owner)}`,
            }))}
          />
        </Section>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={pageTitle} description={word('incident.description')} />
      {incidents.map((each) => (
        <Card key={each.id}>
          <div className="flex flex-wrap items-center gap-2">
            {reference(`quality-safety/incidents/${each.id}`, each.ref)}
            <Pill group="incidentClass" value={each.class} tone="warning" />
            <Pill group="incidentStatus" value={each.status} />
            <span className="text-sm text-text-muted">{date(each.day)}</span>
          </div>
          <p className="mt-2 font-medium">{text(each, 'title')}</p>
          <p className="max-w-prose text-text-muted">{text(each, 'summary')}</p>
        </Card>
      ))}
    </div>
  );
}
