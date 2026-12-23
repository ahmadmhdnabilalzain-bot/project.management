/** What the design stage fixed: the steps, the specification with its makers, the estimate. */
import { useTranslation } from 'react-i18next';
import { DataTable } from '../../../components/ui/data-table';
import { useSystemsData } from '../systems/data';
import { standingOf, type Standing } from '../systems/model';
import { RecordLink, ShowcaseHeader, StatusPill } from '../ui';
import { ApprovalLink, canOpen, Section, Steps, useStages } from './use-stages';

const TONES = {
  complies: 'success',
  deviates: 'danger',
  waiting: 'info',
  not_submitted: 'neutral',
} as const;

/** How a system stands today, in one word. */
export function wordFor({ round, state, comparison }: Standing): keyof typeof TONES {
  if (!round) return 'not_submitted';
  if (comparison?.clauses.some((clause) => clause.verdict === 'deviates')) return 'deviates';
  return state === 'approved' || state === 'approved_comments' ? 'complies' : 'waiting';
}

export function DesignPage() {
  const { t } = useTranslation('showcase-stages');
  const { view, day, say, money, company, format } = useStages();
  const { systems } = useSystemsData();
  if (!view) return null;
  const { estimate } = view;
  const total = estimate?.lines.reduce((sum, line) => sum + line.amount_aed, 0) ?? 0;
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader title={t('design')} description={t('designHint')} />
      <Section title={t('steps')}>
        <Steps
          steps={view.design.map((step) => ({
            id: step.id,
            when: day(step.date),
            title: say(step.title, step.title_ar),
            note: (
              <span className="flex flex-col">
                <span className="text-text">{say(step.fixed, step.fixed_ar)}</span>
                <span>
                  {company(step.by)}
                  {step.approved && ` · ${t('approvedByDeveloper')}`}
                </span>
                {step.approval && (
                  <ApprovalLink id={step.approval}>{t('openApproval')}</ApprovalLink>
                )}
              </span>
            ),
          }))}
        />
      </Section>
      <Section title={t('specifications')}>
        <DataTable
          caption={t('specifications')}
          isCaptionHidden
          hasStickyFirstColumn
          rows={[...systems].sort((a, b) => a.section.localeCompare(b.section))}
          getRowId={(each) => each.id}
          columns={[
            {
              key: 'section',
              header: t('section'),
              cell: (each) => {
                const words = (
                  <>
                    <bdi>{each.section}</bdi> {say(each.title, each.title_ar)}
                  </>
                );
                const to = `systems/systems/${each.id}`;
                return canOpen(to) ? (
                  <span className="inline-block min-w-44">
                    <RecordLink to={to} isWrapping>
                      {words}
                    </RecordLink>
                  </span>
                ) : (
                  words
                );
              },
            },
            {
              key: 'today',
              header: t('today'),
              cell: (each) => {
                const word = wordFor(standingOf(each));
                return <StatusPill tone={TONES[word]}>{t(`standing.${word}`)}</StatusPill>;
              },
            },
            {
              key: 'makers',
              header: t('vendors'),
              cell: (each) => (
                <span className="inline-block min-w-48">
                  <bdi>{each.vendor_list.makers.join(' · ')}</bdi>
                </span>
              ),
            },
            { key: 'by', header: t('reviewedBy'), cell: (each) => company(each.reviewer_company) },
          ]}
        />
      </Section>
      {estimate && (
        <Section title={t('estimate')}>
          <p className="text-sm text-text-muted">
            <bdi>{company(estimate.by)}</bdi> · {day(estimate.date)}
          </p>
          <DataTable
            caption={t('estimate')}
            isCaptionHidden
            rows={[
              ...estimate.lines.map((line) => ({
                id: line.item,
                name: say(line.item, line.item_ar),
                amount: line.amount_aed,
              })),
              { id: 'total', name: t('total'), amount: total },
            ]}
            getRowId={(each) => each.id}
            columns={[
              { key: 'item', header: t('item'), cell: (each) => each.name },
              {
                key: 'amount',
                header: t('aed'),
                align: 'end',
                cell: (each) => money(each.amount),
              },
            ]}
          />
          <p className="text-sm text-text-muted">
            {t('estimateCount', { number: format.number(estimate.lines.length) })}
          </p>
        </Section>
      )}
    </div>
  );
}
