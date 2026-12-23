/** Toolbox talks, observations and incidents: a register and a record page for each. */
import { Card } from '../../../../components/ui/card';
import type { PageProps } from '../../define-area';
import { Facts, Register, RecordLink, ShowcaseHeader, Timeline } from '../../ui';
import { useNames, useSafety } from '../data';
import { filterOf, Pill, Section, useWords } from '../shared';
import { isSketchKind, Sketch } from '../sketch';
import { Missing, RecordHeader } from './common';

const reference = (to: string, ref: string) => (
  <RecordLink to={to}>
    <span dir="ltr" className="whitespace-nowrap">
      {ref}
    </span>
  </RecordLink>
);

export function TalksScreen({ recordId }: PageProps) {
  const words = useWords();
  const names = useNames();
  const { toolbox_talks: talks } = useSafety();
  const { word, text, date, number } = words;
  const pageTitle = word('talk.title');
  const record = talks.find((each) => each.id === recordId);

  if (recordId !== undefined && !record) return <Missing />;
  if (record) {
    return (
      <div className="flex flex-col gap-5">
        <RecordHeader
          page="talks"
          pageTitle={pageTitle}
          title={text(record, 'topic')}
          reference={record.ref}
        />
        <Facts
          facts={[
            { label: word('field.date'), value: date(record.day) },
            { label: word('field.location'), value: `${record.floor}, ${text(record, 'zone')}` },
            { label: word('field.presenter'), value: names.person(record.presenter) },
            { label: word('field.company'), value: names.company(record.company) },
            { label: word('field.language'), value: word(`talkLanguage.${record.language}`) },
            { label: word('field.attendance'), value: number(record.attendees) },
          ]}
        />
      </div>
    );
  }
  const rows = [...talks].sort((a, b) => b.day - a.day);
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={pageTitle} />
      <Register
        caption={pageTitle}
        rows={rows}
        getRowId={(each) => each.id}
        searchText={(each) => `${each.ref} ${each.topic} ${each.topic_ar}`}
        filters={[
          filterOf(
            words,
            'language',
            word('field.language'),
            rows,
            (e) => e.language,
            'talkLanguage',
          ),
          filterOf(words, 'floor', word('field.floor'), rows, (each) => each.floor),
        ]}
        columns={[
          {
            key: 'ref',
            header: word('field.number'),
            cell: (each) => reference(`quality-safety/talks/${each.id}`, each.ref),
            sortBy: (each) => each.ref,
          },
          { key: 'topic', header: word('field.topic'), cell: (each) => text(each, 'topic') },
          {
            key: 'date',
            header: word('field.date'),
            cell: (each) => date(each.day),
            sortBy: (each) => each.day,
          },
          {
            key: 'location',
            header: word('field.location'),
            cell: (each) => `${each.floor}, ${text(each, 'zone')}`,
          },
          {
            key: 'presenter',
            header: word('field.presenter'),
            cell: (each) => names.person(each.presenter),
          },
          {
            key: 'attendance',
            header: word('field.attendance'),
            align: 'end',
            cell: (each) => number(each.attendees),
            sortBy: (each) => each.attendees,
          },
        ]}
      />
    </div>
  );
}

export function ObservationsScreen({ recordId }: PageProps) {
  const words = useWords();
  const names = useNames();
  const { observations } = useSafety();
  const { word, text, date } = words;
  const pageTitle = word('observation.title');
  const record = observations.find((each) => each.id === recordId);

  if (recordId !== undefined && !record) return <Missing />;
  if (record) {
    const sketch = record.sketch && isSketchKind(record.sketch) ? record.sketch : null;
    const title = text(record, 'title');
    return (
      <div className="flex flex-col gap-5">
        <RecordHeader
          page="observations"
          pageTitle={pageTitle}
          title={title}
          reference={record.ref}
          pills={
            <>
              <Pill group="observationStatus" value={record.status} />
              <Pill group="risk" value={record.risk ?? 'none'} />
            </>
          }
        />
        <Facts
          facts={[
            { label: word('field.type'), value: word(`observationType.${record.type}`) },
            { label: word('field.location'), value: `${record.floor}, ${text(record, 'zone')}` },
            { label: word('field.raisedBy'), value: names.person(record.raised_by) },
            { label: word('field.assignee'), value: names.company(record.assignee) },
            { label: word('field.raised'), value: date(record.raised_day) },
            { label: word('field.due'), value: date(record.due_day) },
          ]}
        />
        <Section title={word('observation.action')}>
          <p className="max-w-prose">{text(record, 'action')}</p>
        </Section>
        {sketch && (
          <Section title={word('sketch.title')}>
            <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
              <Sketch
                kind={sketch}
                state="found"
                label={word('sketch.found', { what: title })}
                caption={word('observation.asSeen')}
              />
              {record.status === 'closed' && (
                <Sketch
                  kind={sketch}
                  state="done"
                  label={word('sketch.done', { what: title })}
                  caption={word('observation.asClosed')}
                />
              )}
            </div>
            <p className="text-sm text-text-muted">{word('sketch.caption')}</p>
          </Section>
        )}
      </div>
    );
  }
  const rows = [...observations].sort((a, b) => b.raised_day - a.raised_day);
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={pageTitle} />
      <Register
        caption={pageTitle}
        rows={rows}
        getRowId={(each) => each.id}
        searchText={(each) => `${each.ref} ${each.title} ${each.title_ar}`}
        filters={[
          filterOf(words, 'type', word('field.type'), rows, (e) => e.type, 'observationType'),
          filterOf(words, 'risk', word('field.risk'), rows, (e) => e.risk ?? 'none', 'risk'),
          filterOf(
            words,
            'status',
            word('field.status'),
            rows,
            (each) => each.status,
            'observationStatus',
          ),
        ]}
        columns={[
          {
            key: 'ref',
            header: word('field.number'),
            cell: (each) => reference(`quality-safety/observations/${each.id}`, each.ref),
            sortBy: (each) => each.ref,
          },
          { key: 'title', header: word('field.title'), cell: (each) => text(each, 'title') },
          {
            key: 'type',
            header: word('field.type'),
            cell: (each) => word(`observationType.${each.type}`),
          },
          {
            key: 'risk',
            header: word('field.risk'),
            cell: (each) => <Pill group="risk" value={each.risk ?? 'none'} />,
          },
          {
            key: 'location',
            header: word('field.location'),
            cell: (each) => `${each.floor}, ${text(each, 'zone')}`,
          },
          {
            key: 'raised',
            header: word('field.raised'),
            cell: (each) => date(each.raised_day),
            sortBy: (each) => each.raised_day,
          },
          {
            key: 'status',
            header: word('field.status'),
            cell: (each) => <Pill group="observationStatus" value={each.status} />,
          },
        ]}
      />
    </div>
  );
}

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
            { label: word('field.location'), value: `${record.floor}, ${text(record, 'zone')}` },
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
