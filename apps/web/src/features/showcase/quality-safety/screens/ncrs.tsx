import { Card } from '../../../../components/ui/card';
import type { PageProps } from '../../define-area';
import { Facts, LinkedRecords, Register, RecordLink, ShowcaseHeader, Timeline } from '../../ui';
import { useViewer } from '../../viewer';
import { useContracts, useNames, useQuality } from '../data';
import { DrawingLink } from '../record-links';
import { isNcrOpen, isNcrOverdue, ncrCostFor } from '../model';
import { filterOf, Pill, Section, useWords } from '../shared';
import { isSketchKind, Sketch } from '../sketch';
import { Missing, RecordHeader } from './common';

export function NcrsScreen({ recordId }: PageProps) {
  const words = useWords();
  const names = useNames();
  const viewer = useViewer();
  const contracts = useContracts();
  const { ncrs, ncr_costs: costs, ncr_details: details } = useQuality();
  const { word, text, date, format } = words;
  const stories = new Map(details.map((story) => [story.ncr, story]));
  const rows = ncrs
    .flatMap((ncr) => {
      const story = stories.get(ncr.id);
      return story ? [{ ...ncr, story }] : [];
    })
    .sort((a, b) => b.raised_day - a.raised_day);
  const record = rows.find((each) => each.id === recordId);
  const pageTitle = word('ncr.title');

  if (recordId !== undefined && !record) return <Missing />;
  if (record) {
    const { story } = record;
    const cost = ncrCostFor(record, costs, contracts, viewer?.companyId ?? '');
    const isPutRight =
      record.reinspection === 'passed' || ['accepted', 'closed'].includes(record.status);
    const sketch = isSketchKind(story.sketch) ? story.sketch : 'material';
    const title = text(story, 'title');
    return (
      <div className="flex flex-col gap-5">
        <RecordHeader
          page="ncrs"
          pageTitle={pageTitle}
          title={title}
          reference={record.ref}
          pills={
            <>
              <Pill group="ncrStatus" value={record.status} />
              <Pill group="severity" value={record.severity} />
              {isNcrOverdue(record) && <Pill group="ncr" value="overdue" tone="danger" />}
            </>
          }
        />
        <p className="max-w-prose">
          {words.language.startsWith('ar') ? story.description_ar : record.description}
        </p>
        <Facts
          facts={[
            {
              label: word('field.location'),
              value: words.language.startsWith('ar') ? story.location_ar : record.location,
            },
            { label: word('field.category'), value: word(`category.${record.category}`) },
            { label: word('field.responsible'), value: names.company(record.responsible_company) },
            { label: word('field.issuedBy'), value: names.company(record.issuer_company) },
            { label: word('field.raisedBy'), value: names.person(record.raised_by) },
            { label: word('field.due'), value: date(record.due_day) },
            {
              label: word('field.delay'),
              value:
                record.delay_days_estimate === null
                  ? word('ncr.noDelay')
                  : word('ncr.delayDays', { count: record.delay_days_estimate }),
            },
            {
              label: word('field.disposition'),
              value: word(`disposition.${record.disposition ?? 'open'}`),
            },
            ...(story.drawing
              ? [{ label: word('field.drawing'), value: <DrawingLink drawing={story.drawing} /> }]
              : []),
          ]}
        />
        <div className="grid gap-4 lg:grid-cols-3">
          <Section title={word('ncr.cause')}>
            <p>{text(story, 'cause')}</p>
          </Section>
          <Section title={word('ncr.correction')}>
            <p>{text(story, 'correction')}</p>
          </Section>
          <Section title={word('ncr.prevention')}>
            <p>{text(story, 'prevention')}</p>
          </Section>
        </div>
        <Section title={word('sketch.title')}>
          <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
            <Sketch
              kind={sketch}
              state="found"
              label={word('sketch.found', { what: title })}
              caption={word('ncr.before')}
            />
            {isPutRight ? (
              <Sketch
                kind={sketch}
                state="done"
                label={word('sketch.done', { what: title })}
                caption={word('ncr.after')}
              />
            ) : (
              <p className="flex items-center justify-center rounded-card border border-dashed border-divider-strong p-4 text-center text-text-muted">
                {word('ncr.awaitingProof')}
              </p>
            )}
          </div>
          <p className="text-sm text-text-muted">{word('sketch.caption')}</p>
        </Section>
        {cost && (
          <Card title={word('ncr.cost')}>
            <p className="font-medium">
              {cost.estimated_cost_aed === null
                ? word('ncr.costNone', {
                    basis: word(`basis.${cost.no_backcharge_basis ?? 'rework_at_own_cost'}`),
                  })
                : word('ncr.costEstimate', {
                    amount: format.number(cost.estimated_cost_aed, {
                      style: 'currency',
                      currency: 'AED',
                      maximumFractionDigits: 0,
                    }),
                  })}
            </p>
            <p className="text-sm text-text-muted">{word('ncr.costPrivate')}</p>
          </Card>
        )}
        <Timeline
          steps={[
            {
              id: 'raised',
              when: date(record.raised_day),
              title: word('ncr.history.raised'),
              note: names.person(record.raised_by),
            },
            ...(record.closed_day === null
              ? [{ id: 'due', when: date(record.due_day), title: word('ncr.history.due') }]
              : [
                  {
                    id: 'closed',
                    when: date(record.closed_day),
                    title: word('ncr.history.closed'),
                  },
                ]),
          ]}
        />
        <LinkedRecords refId={`quality-safety/ncrs/${record.id}`} />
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
          `${each.ref} ${each.story.title} ${each.story.title_ar} ${names.company(each.responsible_company)}`
        }
        filters={[
          {
            key: 'state',
            label: word('field.status'),
            valueOf: (each) => (isNcrOpen(each) ? 'open' : 'closed'),
            options: [
              { value: 'open', label: word('ncr.open') },
              { value: 'closed', label: word('ncrStatus.closed') },
            ],
          },
          filterOf(words, 'severity', word('field.severity'), rows, (e) => e.severity, 'severity'),
          filterOf(
            words,
            'company',
            word('field.responsible'),
            rows,
            (each) => each.responsible_company,
            undefined,
            names.company,
          ),
        ]}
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
            sortBy: (each) => each.ref,
          },
          { key: 'title', header: word('field.title'), cell: (each) => text(each.story, 'title') },
          {
            key: 'severity',
            header: word('field.severity'),
            cell: (each) => <Pill group="severity" value={each.severity} />,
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
            sortBy: (each) => each.due_day,
          },
          {
            key: 'status',
            header: word('field.status'),
            cell: (each) => <Pill group="ncrStatus" value={each.status} />,
          },
        ]}
      />
    </div>
  );
}
