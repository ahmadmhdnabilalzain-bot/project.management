/** What the design stage fixed: the steps, the specification with its makers, the estimate. */
import { useTranslation } from 'react-i18next';
import { DataTable } from '../../../components/ui/data-table';
import { ShowcaseHeader } from '../ui';
import { ApprovalLink, Section, Steps, useStages } from './use-stages';

export function DesignPage() {
  const { t } = useTranslation('showcase-stages');
  const { view, day, say, money, company, format } = useStages();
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
          rows={view.specifications}
          getRowId={(each) => each.section}
          columns={[
            {
              key: 'section',
              header: t('section'),
              cell: (each) => (
                <span>
                  <bdi>{each.section}</bdi> {say(each.title, each.title_ar)}
                </span>
              ),
            },
            {
              key: 'systems',
              header: t('systems'),
              cell: (each) => say(each.systems, each.systems_ar),
            },
            { key: 'by', header: t('designedBy'), cell: (each) => company(each.by) },
            {
              key: 'makers',
              header: t('vendors'),
              cell: (each) => <bdi>{each.makers.join(' · ')}</bdi>,
            },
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
