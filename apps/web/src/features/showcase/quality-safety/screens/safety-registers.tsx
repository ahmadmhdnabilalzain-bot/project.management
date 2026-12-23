/** Toolbox talks and observations: a register and a record page for each. */
import type { PageProps } from '../../define-area';
import { Facts, Register, ShowcaseHeader } from '../../ui';
import { useNames, useSafety } from '../data';
import { filterOf, Pill, Section, useWords } from '../shared';
import { isSketchKind, Sketch } from '../sketch';
import { Missing, RecordHeader, reference } from './common';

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
            {
              label: word('field.location'),
              value: words.place(record.floor, text(record, 'zone')),
            },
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
          filterOf(
            words,
            'floor',
            word('field.floor'),
            rows,
            (e) => e.floor,
            undefined,
            words.floor,
          ),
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
            cell: (each) => words.place(each.floor, text(each, 'zone')),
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
            {
              label: word('field.location'),
              value: words.place(record.floor, text(record, 'zone')),
            },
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
            cell: (each) => words.place(each.floor, text(each, 'zone')),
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
