import { DataTable } from '../../../../components/ui/data-table';
import type { PageProps } from '../../define-area';
import { Facts, LinkedRecords, Register, RecordLink, ShowcaseHeader, Timeline } from '../../ui';
import { picturesOf } from '../../site-record-pictures';
import { SitePictures } from '../../site-pictures';
import { useNames, useQuality } from '../data';
import { libraryPicture } from '../library-pictures';
import { DrawingLink, SubmittalLink } from '../record-links';
import { Picture } from '../../materials/parts';
import { filterOf, Pill, Section, useWords } from '../shared';
import { isSketchKind, Sketch, sketchOfTrade } from '../sketch';
import type { Inspection } from '../types';
import { Missing, RecordHeader } from './common';

type Kind = Inspection['kind'];

const slugOf = (kind: Kind) => (kind === 'work' ? 'inspections' : 'material-inspections');

export function InspectionsScreen({ kind, recordId }: PageProps & { readonly kind: Kind }) {
  const words = useWords();
  const names = useNames();
  const { inspections, checklists } = useQuality();
  const { word, text, date } = words;
  const rows = inspections.filter((each) => each.kind === kind);
  const pageTitle = word(kind === 'work' ? 'inspection.workTitle' : 'inspection.materialTitle');
  const record = rows.find((each) => each.id === recordId);

  if (recordId !== undefined && !record) return <Missing />;
  if (record) {
    const checklist = checklists.find((each) => each.id === record.checklist);
    const isDone = record.outcome !== null;
    const itemResult = (index: number) => {
      if (!isDone) return 'unchecked';
      if (!record.failed_items.includes(index)) return 'ok';
      return record.outcome === 'fail' ? 'notOk' : 'commented';
    };
    const sketch = sketchOfTrade(record.trade);
    const picture = record.outcome === 'fail' ? undefined : libraryPicture(record.material);
    const title = text(record, 'title');
    return (
      <div className="flex flex-col gap-5">
        <RecordHeader
          page={slugOf(kind)}
          pageTitle={pageTitle}
          title={title}
          reference={record.number}
          pills={
            <>
              <Pill group="inspectionStatus" value={record.status} />
              <Pill group="outcome" value={record.outcome ?? 'awaited'} />
            </>
          }
        />
        <Facts
          facts={[
            { label: word('field.trade'), value: word(`trade.${record.trade}`) },
            { label: word('field.company'), value: names.company(record.company) },
            {
              label: word('field.location'),
              value: words.place(record.floor, text(record, 'zone')),
            },
            { label: word('field.requestedBy'), value: names.person(record.requested_by) },
            { label: word('field.inspector'), value: names.person(record.inspector) },
            {
              label: word('field.slot'),
              value:
                record.scheduled_day === null
                  ? word('inspection.notBooked')
                  : `${date(record.scheduled_day)} · ${record.booked_time ?? ''}`,
            },
            ...(record.work_package
              ? [
                  {
                    label: word('field.workPackage'),
                    value: names.workPackage(record.work_package),
                  },
                ]
              : []),
            ...(record.drawing
              ? [{ label: word('field.drawing'), value: <DrawingLink drawing={record.drawing} /> }]
              : []),
            ...(record.material
              ? [{ label: word('field.material'), value: text(record, 'material') }]
              : []),
            ...(record.supplier_company
              ? [{ label: word('field.supplier'), value: names.company(record.supplier_company) }]
              : []),
            ...(record.delivery_note_no
              ? [{ label: word('field.deliveryNote'), value: record.delivery_note_no }]
              : []),
            ...(record.quantity !== null
              ? [
                  {
                    label: word('field.quantity'),
                    value: `${words.number(record.quantity)} ${record.unit ?? ''}`,
                  },
                ]
              : []),
            ...(record.submittal
              ? [
                  {
                    label: word('field.submittal'),
                    value: <SubmittalLink submittal={record.submittal} />,
                  },
                ]
              : []),
          ]}
        />
        {checklist && (
          <Section title={word('inspection.checklist', { name: text(checklist, 'name') })}>
            <DataTable
              caption={text(checklist, 'name')}
              isCaptionHidden
              rows={checklist.items.map((item, index) => ({ ...item, index }))}
              getRowId={(item) => String(item.index)}
              columns={[
                {
                  key: 'item',
                  header: word('inspection.item'),
                  cell: (item) => text(item, 'text'),
                },
                {
                  key: 'result',
                  header: word('field.result'),
                  cell: (item) => {
                    const result = itemResult(item.index);
                    const tone = {
                      ok: 'success',
                      notOk: 'danger',
                      commented: 'info',
                      unchecked: 'neutral',
                    } as const;
                    return <Pill group="inspection" value={result} tone={tone[result]} />;
                  },
                },
              ]}
            />
          </Section>
        )}
        {record.comment && (
          <Section title={word('inspection.remarks')}>
            <p className="max-w-prose">{text(record, 'comment')}</p>
          </Section>
        )}
        <SitePictures
          record={record.number}
          date={date(record.scheduled_day ?? record.requested_day)}
        />
        {picture && (
          <Section title={word('sketch.picture')}>
            <figure className="m-0 flex max-w-sm flex-col gap-1.5">
              <Picture
                name={picture.name}
                alt={word('sketch.libraryLabel', { what: text(record, 'material') })}
              />
              <figcaption className="text-sm text-text-muted">
                {word('sketch.library', { source: picture.source ?? word('sketch.ours') })}
              </figcaption>
            </figure>
          </Section>
        )}
        {isDone && !picture && picturesOf(record.number).length === 0 && (
          <Section title={word('sketch.title')}>
            <div className="max-w-sm">
              <Sketch
                kind={isSketchKind(sketch) ? sketch : 'material'}
                state={record.outcome === 'fail' ? 'found' : 'done'}
                label={word(record.outcome === 'fail' ? 'sketch.found' : 'sketch.done', {
                  what: title,
                })}
                caption={word('sketch.caption')}
              />
            </div>
          </Section>
        )}
        <Timeline
          steps={[
            {
              id: 'requested',
              when: date(record.requested_day),
              title: word('inspection.history.requested'),
              note: names.person(record.requested_by),
            },
            ...(record.scheduled_day === null
              ? []
              : [
                  {
                    id: 'slot',
                    when: `${date(record.scheduled_day)} · ${record.booked_time ?? ''}`,
                    title: word(isDone ? 'inspection.history.done' : 'inspection.history.booked'),
                    note: names.person(record.inspector),
                  },
                ]),
          ]}
        />
        <LinkedRecords refId={`quality-safety/${slugOf(kind)}/${record.id}`} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={pageTitle} />
      <Register
        caption={pageTitle}
        rows={rows}
        getRowId={(each) => each.id}
        searchText={(each) =>
          `${each.number} ${each.title} ${each.title_ar} ${each.zone} ${names.company(each.company)}`
        }
        filters={[
          filterOf(words, 'trade', word('field.trade'), rows, (each) => each.trade, 'trade'),
          filterOf(
            words,
            'status',
            word('field.status'),
            rows,
            (each) => each.status,
            'inspectionStatus',
          ),
          filterOf(
            words,
            'result',
            word('field.result'),
            rows,
            (each) => each.outcome ?? 'awaited',
            'outcome',
          ),
        ]}
        columns={[
          {
            key: 'number',
            header: word('field.number'),
            cell: (each) => (
              <RecordLink to={`quality-safety/${slugOf(kind)}/${each.id}`}>
                <span dir="ltr" className="whitespace-nowrap">
                  {each.number}
                </span>
              </RecordLink>
            ),
            sortBy: (each) => each.number,
          },
          { key: 'title', header: word('field.title'), cell: (each) => text(each, 'title') },
          {
            key: 'trade',
            header: word('field.trade'),
            cell: (each) => word(`trade.${each.trade}`),
          },
          { key: 'floor', header: word('field.floor'), cell: (each) => words.floor(each.floor) },
          {
            key: 'company',
            header: word('field.company'),
            cell: (each) => names.company(each.company),
          },
          {
            key: 'slot',
            header: word('field.slot'),
            cell: (each) =>
              each.scheduled_day === null ? word('inspection.notBooked') : date(each.scheduled_day),
            sortBy: (each) => each.scheduled_day ?? each.requested_day,
          },
          {
            key: 'status',
            header: word('field.status'),
            cell: (each) => <Pill group="inspectionStatus" value={each.status} />,
          },
          {
            key: 'result',
            header: word('field.result'),
            cell: (each) => <Pill group="outcome" value={each.outcome ?? 'awaited'} />,
          },
        ]}
      />
    </div>
  );
}
