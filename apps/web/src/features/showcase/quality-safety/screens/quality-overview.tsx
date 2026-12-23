import { DataTable } from '../../../../components/ui/data-table';
import { Figures, RecordLink, ShowcaseHeader } from '../../ui';
import { useNames, useQuality } from '../data';
import { isNcrOpen, isNcrOverdue, tallySnags, type SnagTally } from '../model';
import { Pill, Section, useWords } from '../shared';
import type { Inspection } from '../types';

export function QualityOverviewScreen() {
  const words = useWords();
  const names = useNames();
  const { inspections, ncrs, ncr_details: details, snags } = useQuality();
  const { word, text, date, number, format } = words;
  const open = ncrs.filter(isNcrOpen).sort((a, b) => a.due_day - b.due_day);
  const done = inspections.filter((each) => each.outcome !== null);
  const passed = done.filter((each) => each.outcome !== 'fail').length;
  const coming = inspections
    .filter((each) => each.outcome === null)
    .sort((a, b) => (a.scheduled_day ?? 999) - (b.scheduled_day ?? 999));
  const failed = done.filter((e) => e.outcome === 'fail' && (e.scheduled_day ?? -999) >= -30);
  const byTrade = tallySnags(snags, 'trade').sort((a, b) => b.unfixed - a.unfixed);
  const byFloor = tallySnags(snags, 'floor').sort((a, b) => a.key.localeCompare(b.key));
  const unfixed = byFloor.reduce((sum, each) => sum + each.unfixed, 0);
  const checking = byFloor.reduce((sum, each) => sum + each.checking, 0);

  const inspectionLink = (each: Inspection) => (
    <RecordLink
      to={`quality-safety/${each.kind === 'work' ? 'inspections' : 'material-inspections'}/${each.id}`}
    >
      <span dir="ltr" className="whitespace-nowrap">
        {each.number}
      </span>
    </RecordLink>
  );
  const inspectionTable = (caption: string, rows: readonly Inspection[]) => (
    <DataTable
      caption={caption}
      isCaptionHidden
      rows={rows}
      getRowId={(each) => each.id}
      emptyState={<p className="text-text-muted">{word('quality.none')}</p>}
      columns={[
        { key: 'number', header: word('field.number'), cell: inspectionLink },
        { key: 'title', header: word('field.title'), cell: (each) => text(each, 'title') },
        {
          key: 'slot',
          header: word('field.slot'),
          cell: (each) =>
            each.scheduled_day === null ? word('inspection.notBooked') : date(each.scheduled_day),
        },
      ]}
    />
  );
  const tally = (
    caption: string,
    header: string,
    rows: SnagTally[],
    name: (k: string) => string,
  ) => (
    <DataTable
      caption={caption}
      isCaptionHidden
      rows={rows}
      getRowId={(each) => each.key}
      columns={[
        { key: 'key', header, cell: (each) => name(each.key) },
        {
          key: 'unfixed',
          header: word('quality.toFix'),
          align: 'end',
          cell: (each) => number(each.unfixed),
        },
        {
          key: 'checking',
          header: word('quality.checking'),
          align: 'end',
          cell: (each) => number(each.checking),
        },
        {
          key: 'accepted',
          header: word('quality.accepted'),
          align: 'end',
          cell: (each) => number(each.accepted),
        },
        {
          key: 'total',
          header: word('quality.total'),
          align: 'end',
          cell: (each) => number(each.total),
        },
      ]}
    />
  );

  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader title={word('quality.title')} description={word('quality.description')} />
      <Figures
        tiles={[
          {
            label: word('quality.openNcrs'),
            value: number(open.length),
            status: {
              tone: 'danger',
              label: word('quality.overdueNcrs', {
                count: open.filter(isNcrOverdue).length,
                number: number(open.filter(isNcrOverdue).length),
              }),
            },
          },
          { label: word('quality.waiting'), value: number(coming.length) },
          {
            label: word('quality.passRate'),
            value: format.number(done.length ? passed / done.length : 0, {
              style: 'percent',
              maximumFractionDigits: 0,
            }),
            unit: word('quality.passNote', { count: done.length, number: number(done.length) }),
          },
          {
            label: word('quality.unfixed'),
            value: number(unfixed),
            unit: word('quality.unfixedNote', { count: checking, number: number(checking) }),
          },
        ]}
      />
      <Section title={word('quality.attention')}>
        <DataTable
          caption={word('quality.attention')}
          isCaptionHidden
          rows={open}
          getRowId={(each) => each.id}
          columns={[
            {
              key: 'ref',
              header: word('field.number'),
              cell: (each) => (
                <RecordLink to={`quality-safety/ncrs/${each.id}`}>
                  <span dir="ltr" className="whitespace-nowrap">
                    {each.ref}
                  </span>
                </RecordLink>
              ),
            },
            {
              key: 'title',
              header: word('field.title'),
              cell: (each) => {
                const story = details.find((d) => d.ncr === each.id);
                return story ? text(story, 'title') : each.description;
              },
            },
            {
              key: 'company',
              header: word('field.responsible'),
              cell: (each) => names.company(each.responsible_company),
            },
            {
              key: 'due',
              header: word('field.due'),
              cell: (each) => (
                <span className={isNcrOverdue(each) ? 'font-medium text-critical' : undefined}>
                  {date(each.due_day)}
                </span>
              ),
            },
            {
              key: 'status',
              header: word('field.status'),
              cell: (each) => <Pill group="ncrStatus" value={each.status} />,
            },
          ]}
        />
      </Section>
      <div className="grid gap-5 xl:grid-cols-2">
        <Section title={word('quality.coming')}>
          {inspectionTable(word('quality.coming'), coming.slice(0, 8))}
        </Section>
        <Section title={word('quality.failed')}>
          {inspectionTable(word('quality.failed'), failed)}
        </Section>
        <Section title={word('quality.snagsByTrade')}>
          {tally(word('quality.snagsByTrade'), word('field.trade'), byTrade, (key) =>
            word(`trade.${key}`),
          )}
        </Section>
        <Section title={word('quality.snagsByFloor')}>
          {tally(word('quality.snagsByFloor'), word('field.floor'), byFloor, words.floor)}
        </Section>
      </div>
    </div>
  );
}
