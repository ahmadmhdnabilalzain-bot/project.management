/** The four stages as one line, where the project is, and what each stage fixed. */
import { useTranslation } from 'react-i18next';
import { Card } from '../../../components/ui/card';
import { cx } from '../../../components/ui/class-names';
import { DataTable } from '../../../components/ui/data-table';
import { RecordLink, ShowcaseHeader, StatusPill } from '../ui';
import { decisionsOf } from './decisions';
import { ApprovalLink, canOpen, Section, Steps, useStages } from './use-stages';

const TONES = { done: 'success', current: 'info', ahead: 'neutral' } as const;

export function OverviewPage() {
  const { t } = useTranslation('showcase-stages');
  const { view, day, format, say } = useStages();
  if (!view) return null;
  const { tender } = view;
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader title={t('overview')} description={t('overviewHint')} />
      <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label={t('overview')}>
        {view.stages.map((stage, index) => (
          <li key={stage.id} aria-current={stage.state === 'current' ? 'step' : undefined}>
            <Card
              className={cx(
                'flex h-full flex-col gap-2',
                stage.state === 'current' && 'border-info-line',
              )}
            >
              <p className="text-sm text-text-muted">
                {t('step', { number: format.number(index + 1) })}
              </p>
              <h2 className="text-lg font-medium">{t(`stage.${stage.id}`)}</h2>
              <p className="text-sm">
                {t('period', { from: day(stage.start_date), to: day(stage.end_date) })}
              </p>
              <span className="self-start">
                <StatusPill tone={TONES[stage.state]}>{t(`state.${stage.state}`)}</StatusPill>
              </span>
              <p className="text-sm text-text-muted">{t(`fixes.${stage.id}`)}</p>
            </Card>
          </li>
        ))}
      </ol>
      <Section title={t('decisions')}>
        <DataTable
          caption={t('decisions')}
          isCaptionHidden
          rows={decisionsOf(view)}
          getRowId={(each) => each.id}
          columns={[
            {
              key: 'what',
              header: t('fixedWhat'),
              cell: (each) => {
                const words =
                  each.id === 'approval'
                    ? t('decision.approval', { company: tender.award.winner })
                    : t(`decision.${each.id}`);
                return each.to && canOpen(each.to) ? (
                  <RecordLink to={each.to}>{words}</RecordLink>
                ) : (
                  words
                );
              },
            },
            { key: 'stage', header: t('stageLabel'), cell: (each) => t(`stage.${each.stage}`) },
            { key: 'by', header: t('decidedBy'), cell: (each) => t(`decider.${each.by}`) },
            {
              key: 'when',
              header: t('when'),
              cell: (each) => (each.date ? day(each.date) : t('notYet')),
            },
          ]}
        />
      </Section>
      <Section title={t('sinceAward')}>
        <Steps
          steps={view.construction.map((each) => ({
            id: each.id,
            when: day(each.date),
            title: say(each.title, each.title_ar),
            ...(each.note || each.approval
              ? {
                  note: (
                    <span className="flex flex-col">
                      {each.note && <span>{say(each.note, each.note_ar ?? each.note)}</span>}
                      {each.approval && (
                        <ApprovalLink id={each.approval}>{t('openApproval')}</ApprovalLink>
                      )}
                    </span>
                  ),
                }
              : {}),
          }))}
        />
      </Section>
    </div>
  );
}
