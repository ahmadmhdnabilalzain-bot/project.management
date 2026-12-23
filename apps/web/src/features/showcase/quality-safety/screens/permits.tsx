import { DataTable } from '../../../../components/ui/data-table';
import type { PageProps } from '../../define-area';
import { Facts, Register, RecordLink, ShowcaseHeader, Timeline } from '../../ui';
import { useNames, useSafety } from '../data';
import { permitClock, permitEnd, permitsToday, teamSize } from '../model';
import { filterOf, Pill, Section, useSiteMinute, useWords, type Words } from '../shared';
import type { Permit } from '../types';
import { Missing, RecordHeader } from './common';

/** What is left of a permit's validity, in words. */
export function timeLeft(words: Words, permit: Permit, minute: number): string {
  const { word, number } = words;
  if (permit.status === 'suspended') return word('permit.stopped');
  if (permit.status === 'requested') return word('permit.notIssued');
  if (permit.status !== 'active') return '–';
  const clock = permitClock(permit, minute);
  if (clock.state === 'ended') return word('permit.ended');
  const values = {
    hours: number(Math.floor(clock.minutes / 60)),
    minutes: number(clock.minutes % 60),
  };
  return word(clock.state === 'running' ? 'permit.left' : 'permit.startsIn', values);
}

const permitLink = (permit: Permit) => (
  <RecordLink to={`quality-safety/permits/${permit.id}`}>
    <span dir="ltr" className="whitespace-nowrap">
      {permit.ref}
    </span>
  </RecordLink>
);

/** The permits of today, soonest to run out first. */
export function TodayPermits({ permits }: { readonly permits: readonly Permit[] }) {
  const words = useWords();
  const names = useNames();
  const minute = useSiteMinute();
  const { word, text } = words;
  return (
    <DataTable
      caption={word('permit.today')}
      isCaptionHidden
      hasStickyFirstColumn
      rows={permitsToday(permits)}
      getRowId={(permit) => permit.id}
      columns={[
        { key: 'ref', header: word('field.number'), cell: permitLink },
        {
          key: 'type',
          header: word('field.type'),
          cell: (permit) => word(`permitType.${permit.type}`),
        },
        {
          key: 'title',
          header: word('field.title'),
          cell: (permit) => (
            <span>
              {text(permit, 'title')}
              <span className="block text-sm text-text-muted">
                {words.place(permit.floor, text(permit, 'zone'))} · {names.company(permit.company)}
              </span>
            </span>
          ),
        },
        {
          key: 'status',
          header: word('field.status'),
          cell: (permit) => <Pill group="permitStatus" value={permit.status} />,
        },
        {
          key: 'left',
          header: word('field.timeLeft'),
          cell: (permit) => timeLeft(words, permit, minute),
        },
      ]}
    />
  );
}

export function PermitsScreen({ recordId }: PageProps) {
  const words = useWords();
  const names = useNames();
  const minute = useSiteMinute();
  const { permits, hazards, controls } = useSafety();
  const { word, text, date, number } = words;
  const pageTitle = word('permit.title');
  const record = permits.find((each) => each.id === recordId);
  const nameOf = (list: typeof hazards, id: string) => {
    const found = list.find((each) => each.id === id);
    return found ? text(found, 'name') : id;
  };

  if (recordId !== undefined && !record) return <Missing />;
  if (record) {
    // The day the validity ends, counted from the start day in whole days.
    const endDay = Math.floor((permitEnd(record) - 1) / (24 * 60));
    return (
      <div className="flex flex-col gap-5">
        <RecordHeader
          page="permits"
          pageTitle={pageTitle}
          title={text(record, 'title')}
          reference={record.ref}
          pills={<Pill group="permitStatus" value={record.status} />}
        />
        {record.note && (
          <Section
            title={word(record.status === 'rejected' ? 'permit.refusal' : 'permit.suspension')}
          >
            <p className="max-w-prose">{text(record, 'note')}</p>
          </Section>
        )}
        <Facts
          facts={[
            { label: word('field.type'), value: word(`permitType.${record.type}`) },
            {
              label: word('field.location'),
              value: words.place(record.floor, text(record, 'zone')),
            },
            { label: word('field.company'), value: names.company(record.company) },
            { label: word('field.requestedBy'), value: names.person(record.requested_by) },
            {
              label: word('field.issuedBy'),
              value: record.issued_by ? names.person(record.issued_by) : word('permit.notIssued'),
            },
            {
              label: word('field.valid'),
              value: `${date(record.start_day)} · ${record.start_time}`,
            },
            {
              label: word('field.validity'),
              value: word('permit.hours', { count: record.valid_hours }),
            },
            { label: word('field.timeLeft'), value: timeLeft(words, record, minute) },
            { label: word('field.people'), value: number(teamSize(record)) },
          ]}
        />
        <div className="grid gap-5 lg:grid-cols-2">
          <Section title={word('permit.hazards')}>
            <ul className="list-disc ps-5">
              {record.hazards.map((id) => (
                <li key={id}>{nameOf(hazards, id)}</li>
              ))}
            </ul>
          </Section>
          <Section title={word('permit.controls')}>
            <ul className="list-disc ps-5">
              {record.controls.map((id) => (
                <li key={id}>{nameOf(controls, id)}</li>
              ))}
            </ul>
          </Section>
        </div>
        <Section title={word('permit.team')}>
          <p className="text-sm text-text-muted">{word('permit.counts')}</p>
          <DataTable
            caption={word('permit.team')}
            isCaptionHidden
            rows={record.team}
            getRowId={(member) => `${member.role}-${member.trade}`}
            columns={[
              {
                key: 'role',
                header: word('permit.role'),
                cell: (member) => word(`role.${member.role}`),
              },
              {
                key: 'trade',
                header: word('field.trade'),
                cell: (member) => word(`craft.${member.trade}`),
              },
              {
                key: 'count',
                header: word('permit.count'),
                align: 'end',
                cell: (member) => number(member.count),
              },
            ]}
          />
        </Section>
        <Timeline
          steps={[
            {
              id: 'start',
              when: date(record.start_day),
              title: word('permit.history.asked'),
              note: names.person(record.requested_by),
            },
            { id: 'end', when: date(endDay), title: word('permit.history.ends') },
          ]}
        />
      </div>
    );
  }

  const rows = [...permits].sort((a, b) => b.start_day - a.start_day);
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader title={pageTitle} />
      <Section title={word('permit.today')}>
        <TodayPermits permits={permits} />
      </Section>
      <Section title={word('permit.all')}>
        <Register
          caption={word('permit.all')}
          rows={rows}
          getRowId={(each) => each.id}
          searchText={(each) =>
            `${each.ref} ${each.title} ${each.title_ar} ${names.company(each.company)}`
          }
          filters={[
            filterOf(words, 'type', word('field.type'), rows, (each) => each.type, 'permitType'),
            filterOf(words, 'status', word('field.status'), rows, (e) => e.status, 'permitStatus'),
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
              cell: permitLink,
              sortBy: (each) => each.ref,
            },
            {
              key: 'type',
              header: word('field.type'),
              cell: (each) => word(`permitType.${each.type}`),
            },
            { key: 'title', header: word('field.title'), cell: (each) => text(each, 'title') },
            { key: 'floor', header: word('field.floor'), cell: (each) => words.floor(each.floor) },
            {
              key: 'company',
              header: word('field.company'),
              cell: (each) => names.company(each.company),
            },
            {
              key: 'date',
              header: word('field.date'),
              cell: (each) => date(each.start_day),
              sortBy: (each) => each.start_day,
            },
            {
              key: 'status',
              header: word('field.status'),
              cell: (each) => <Pill group="permitStatus" value={each.status} />,
            },
          ]}
        />
      </Section>
    </div>
  );
}
