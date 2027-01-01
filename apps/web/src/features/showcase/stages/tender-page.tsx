/** The tender: its package, the comparison for those who evaluate, the award and contract set. */
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { DataTable, type DataTableColumn } from '../../../components/ui/data-table';
import { useProjectId } from '../../../shell/use-project-id';
import { Facts, RecordLink, ShowcaseHeader, StatusPill } from '../ui';
import { canOpen, Section, useStages } from './use-stages';
import type { StagesView } from './view';

type Evaluation = NonNullable<StagesView['tender']['evaluation']>;

export function TenderPage() {
  const { t } = useTranslation('showcase-stages');
  const { view, day, say, money } = useStages();
  const projectId = useProjectId() ?? '';
  if (!view) return null;
  const { tender, contractSet, estimate } = view;
  const estimated = estimate?.lines.reduce((sum, line) => sum + line.amount_aed, 0);
  const { award, evaluation } = tender;
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader
        title={t('tender')}
        description={t(`access.${view.access}`)}
        subtitle={<p className="font-medium">{say(tender.title, tender.titleAr)}</p>}
      />
      <Facts
        facts={[
          { label: t('awardedTo'), value: award.winner },
          { label: t('developerApproved'), value: day(award.approvedDate) },
          { label: t('awardDate'), value: day(award.date) },
          ...(award.price === null
            ? []
            : [{ label: t('contractSum'), value: `${money(award.price)} ${t('aed')}` }]),
          ...(estimated === undefined || award.price === null
            ? []
            : [
                {
                  label: t('againstEstimate'),
                  value: t(award.price <= estimated ? 'below' : 'above', {
                    amount: money(Math.abs(estimated - award.price)),
                  }),
                },
              ]),
          { label: t('issued'), value: day(tender.issuedDate) },
          { label: t('deadline'), value: day(tender.deadlineDate) },
          { label: t('opened'), value: day(tender.openedDate) },
        ]}
      />
      {evaluation && <Comparison evaluation={evaluation} />}
      <Section title={t('package')}>
        <ul className="ms-5 list-disc">
          {tender.documents.map((each) => (
            <li key={each.name}>{say(each.name, each.name_ar)}</li>
          ))}
        </ul>
      </Section>
      <Section title={t('addenda')}>
        <ul className="flex flex-col gap-1">
          {tender.addenda.map((each) => (
            <li key={each.id}>
              <bdi>{say(each.title, each.title_ar)}</bdi>
              <span className="text-text-muted"> · {day(each.date)}</span>
            </li>
          ))}
        </ul>
      </Section>
      {tender.clarifications.length > 0 && (
        <Section title={t('clarifications')}>
          <dl className="flex flex-col gap-3">
            {tender.clarifications.map((each) => (
              <div key={each.id}>
                <dt className="font-medium">{say(each.question, each.question_ar)}</dt>
                <dd>{say(each.answer, each.answer_ar)}</dd>
                <dd className="text-sm text-text-muted">{day(each.date)}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
      {contractSet.length > 0 && (
        <Section title={t('contractSet')}>
          <p className="text-sm text-text-muted">{t('contractSetHint')}</p>
          <p>
            <Link
              to={`/projects/${projectId}/document-control`}
              className="text-accent-text underline"
            >
              {t('openDrawings')}
            </Link>
          </p>
          <DataTable
            caption={t('contractSet')}
            isCaptionHidden
            rows={contractSet}
            getRowId={(each) => each.ref + each.name}
            columns={[
              {
                key: 'name',
                header: t('documentName'),
                cell: (each) => say(each.name, each.name_ar),
              },
              { key: 'ref', header: t('reference'), cell: (each) => <bdi>{each.ref}</bdi> },
              {
                key: 'revision',
                header: t('revision'),
                cell: (each) => <bdi>{each.revision}</bdi>,
              },
            ]}
          />
          {canOpen('systems/systems') && (
            <p>
              <RecordLink to="systems/systems">{t('seeSubmitted')}</RecordLink>
            </p>
          )}
        </Section>
      )}
    </div>
  );
}

/** Bidders as columns, so that each line reads across. */
function Comparison({ evaluation }: { readonly evaluation: Evaluation }) {
  const { t } = useTranslation('showcase-stages');
  const { day, say, money, format } = useStages();
  const { bidders, criteria, bill, recommendation, invited, opening } = evaluation;
  const weights = {
    technical: evaluation.technical_weight,
    commercial: evaluation.commercial_weight,
  };
  interface Line {
    readonly id: string;
    readonly name: string;
    readonly values: readonly string[];
  }
  const columns: DataTableColumn<Line>[] = [
    { key: 'name', header: t('item'), cell: (line) => line.name },
    ...bidders.map((bid, index): DataTableColumn<Line> => ({
      key: bid.id,
      header: bid.name,
      align: 'end',
      cell: (line) => line.values[index] ?? '—',
    })),
  ];
  const technical: Line[] = [
    ...criteria.map((each) => ({
      id: each.name,
      name: t('weighted', { name: say(each.name, each.name_ar), weight: each.weight }),
      values: bidders.map((bid) => format.number(each.scores[bid.id] ?? 0)),
    })),
    {
      id: 'technical',
      name: t('technicalScore'),
      values: bidders.map((bid) => format.number(bid.technical_score)),
    },
  ];
  const commercial: Line[] = [
    ...bill.map((line) => ({
      id: line.item,
      name: say(line.item, line.item_ar),
      values: bidders.map((bid) => money(line.prices[bid.id] ?? 0)),
    })),
    { id: 'price', name: t('price'), values: bidders.map((bid) => money(bid.price_aed)) },
    {
      id: 'months',
      name: t('months'),
      values: bidders.map((bid) => format.number(bid.programme_months)),
    },
    {
      id: 'commercial',
      name: t('commercialScore'),
      values: bidders.map((bid) => format.number(bid.commercial_score)),
    },
    {
      id: 'total',
      name: t('totalScore', weights),
      values: bidders.map((bid) => format.number(bid.total_score)),
    },
    { id: 'rank', name: t('rank'), values: bidders.map((bid) => format.number(bid.rank)) },
  ];
  const table = (title: string, rows: readonly Line[]) => (
    <Section title={title}>
      <DataTable
        caption={title}
        isCaptionHidden
        hasStickyFirstColumn
        rows={rows}
        getRowId={(line) => line.id}
        columns={columns}
      />
    </Section>
  );
  return (
    <>
      <Section title={t('recommendation')}>
        <p>
          <bdi>{say(recommendation.note, recommendation.note_ar)}</bdi>
        </p>
        <p className="text-sm text-text-muted">{day(recommendation.date)}</p>
        <ul className="flex flex-col gap-2">
          {bidders.map((bid) => (
            <li key={bid.id} className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{bid.name}</span>
              <StatusPill tone={bid.status === 'awarded' ? 'success' : 'neutral'}>
                {t(`bidStatus.${bid.status}`)}
              </StatusPill>
              <bdi className="text-sm text-text-muted">{say(bid.note, bid.note_ar)}</bdi>
            </li>
          ))}
        </ul>
      </Section>
      {table(t('technical'), technical)}
      {table(t('commercial'), commercial)}
      <p className="text-sm text-text-muted">{t('commercialFormula')}</p>
      <Section title={t('invited')}>
        <ul className="flex flex-col gap-1">
          {invited.map((each) => (
            <li key={each.name}>
              {each.name}
              <span className="text-text-muted"> · {t(`answer.${each.answer}`)}</span>
            </li>
          ))}
        </ul>
        <p className="text-sm text-text-muted">
          {t('openedBy', {
            date: day(opening.date),
            present: say(opening.present.join(', '), opening.present_ar.join('، ')),
          })}
        </p>
      </Section>
    </>
  );
}
