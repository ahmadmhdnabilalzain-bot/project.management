import { useState } from 'react';
import { Card } from '../../../../components/ui/card';
import { Select } from '../../../../components/ui/select';
import type { PageProps } from '../../define-area';
import { Facts, Register, RecordLink, ShowcaseHeader } from '../../ui';
import { useNames, useQuality } from '../data';
import { FloorPlan, PinMark } from '../floor-plan';
import { tallySnags } from '../model';
import { filterOf, Pill, Section, useWords } from '../shared';
import type { Snag } from '../types';
import { Missing, RecordHeader } from './common';

const STATE_TONE = {
  open: 'danger',
  assigned: 'warning',
  rectified: 'info',
  verified: 'info',
  accepted: 'success',
} as const;

export function SnagsScreen({ recordId }: PageProps) {
  const words = useWords();
  const names = useNames();
  const { snags, rooms } = useQuality();
  const { word, text, date, number } = words;
  const pageTitle = word('snags.title');
  const record = snags.find((each) => each.id === recordId);
  // The floor with the most left to do is the one worth showing first.
  const floors = tallySnags(snags, 'floor').sort((a, b) => a.key.localeCompare(b.key));
  const busiest = [...floors].sort((a, b) => b.unfixed - a.unfixed)[0]?.key ?? '';
  const [floor, setFloor] = useState(busiest);
  const [selectedId, setSelectedId] = useState<string>();
  const status = (snag: Snag) => (
    <Pill group="snagStatus" value={snag.status} tone={STATE_TONE[snag.status]} />
  );
  const roomName = (id: string) => {
    const room = rooms.find((each) => each.id === id);
    return room ? text(room, 'name') : id;
  };
  const pinLabel = (snag: Snag) =>
    word('snags.pin', {
      ref: snag.ref,
      title: text(snag, 'title'),
      status: word(`snagStatus.${snag.status}`),
    });
  const plan = (shown: readonly Snag[], onFloor: string, chosen?: string) => (
    <FloorPlan
      rooms={rooms}
      snags={shown}
      language={words.language}
      label={word('snags.planLabel', { floor: words.floor(onFloor) })}
      pinLabel={pinLabel}
      selectedId={chosen}
      {...(recordId === undefined
        ? {
            onSelect: (snag: Snag) => {
              setSelectedId(snag.id);
            },
          }
        : {})}
    />
  );
  const legend = (
    <ul className="flex flex-wrap gap-4 text-sm">
      {(
        [
          ['toFix', 'open'],
          ['checking', 'rectified'],
          ['accepted', 'accepted'],
        ] as const
      ).map(([key, sample]) => (
        <li key={key} className="flex items-center gap-1.5">
          <svg aria-hidden="true" viewBox="-12 -12 24 24" className="size-4">
            <PinMark status={sample} />
          </svg>
          {word(`snags.${key}`)}
        </li>
      ))}
    </ul>
  );

  if (recordId !== undefined && !record) return <Missing />;
  if (record) {
    return (
      <div className="flex flex-col gap-5">
        <RecordHeader
          page="snags"
          pageTitle={pageTitle}
          title={text(record, 'title')}
          reference={record.ref}
          pills={status(record)}
        />
        <Facts
          facts={[
            { label: word('field.floor'), value: words.floor(record.floor) },
            { label: word('field.room'), value: roomName(record.room) },
            { label: word('field.trade'), value: word(`trade.${record.trade}`) },
            { label: word('field.company'), value: names.company(record.company) },
            { label: word('field.priority'), value: word(`priority.${String(record.priority)}`) },
            { label: word('field.logged'), value: date(record.logged_day) },
            { label: word('field.loggedBy'), value: names.person(record.logged_by) },
            { label: word('snags.due'), value: date(record.due_day) },
          ]}
        />
        <Section title={word('snags.where')}>{plan([record], record.floor, record.id)}</Section>
      </div>
    );
  }

  const onFloor = snags.filter((snag) => snag.floor === floor);
  const selected = onFloor.find((snag) => snag.id === selectedId);
  const rows = [...snags].sort((a, b) => b.logged_day - a.logged_day);
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader title={pageTitle} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Select
          label={word('snags.planFloor')}
          value={floor}
          onChange={(event) => {
            setFloor(event.target.value);
          }}
          className="w-52"
          options={floors.map((each) => ({
            value: each.key,
            label: `${words.floor(each.key)} (${number(each.total)})`,
          }))}
        />
        {legend}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
        {plan(onFloor, floor, selected?.id)}
        <Card>
          <p role="status" className="text-sm text-text-muted">
            {word('snags.onFloor', { count: onFloor.length })}
          </p>
          {selected ? (
            <div className="mt-2 flex flex-col items-start gap-2">
              <p className="font-medium">{text(selected, 'title')}</p>
              <p className="text-sm text-text-muted">
                {roomName(selected.room)} · {names.company(selected.company)}
              </p>
              {status(selected)}
              <RecordLink to={`quality-safety/snags/${selected.id}`}>{selected.ref}</RecordLink>
            </div>
          ) : (
            <p className="mt-2">{word('snags.select')}</p>
          )}
        </Card>
      </div>
      <Register
        caption={pageTitle}
        rows={rows}
        getRowId={(each) => each.id}
        searchText={(each) =>
          `${each.ref} ${each.title} ${each.title_ar} ${names.company(each.company)}`
        }
        filters={[
          filterOf(
            words,
            'floor',
            word('field.floor'),
            rows,
            (e) => e.floor,
            undefined,
            words.floor,
          ),
          filterOf(words, 'trade', word('field.trade'), rows, (each) => each.trade, 'trade'),
          filterOf(words, 'status', word('field.status'), rows, (e) => e.status, 'snagStatus'),
        ]}
        columns={[
          {
            key: 'ref',
            header: word('field.number'),
            cell: (each) => (
              <RecordLink to={`quality-safety/snags/${each.id}`}>
                <span dir="ltr" className="whitespace-nowrap">
                  {each.ref}
                </span>
              </RecordLink>
            ),
            sortBy: (each) => each.ref,
          },
          { key: 'title', header: word('field.title'), cell: (each) => text(each, 'title') },
          {
            key: 'location',
            header: word('field.location'),
            cell: (each) => words.place(each.floor, roomName(each.room)),
          },
          {
            key: 'trade',
            header: word('field.trade'),
            cell: (each) => word(`trade.${each.trade}`),
          },
          {
            key: 'company',
            header: word('field.company'),
            cell: (each) => names.company(each.company),
          },
          {
            key: 'due',
            header: word('field.due'),
            cell: (each) => date(each.due_day),
            sortBy: (each) => each.due_day,
          },
          { key: 'status', header: word('field.status'), cell: status },
        ]}
      />
    </div>
  );
}
