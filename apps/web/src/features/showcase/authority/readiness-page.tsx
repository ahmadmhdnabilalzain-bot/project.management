/** What has to be in hand before the completion certificate, and who is late with it. */
import { useTranslation } from 'react-i18next';
import { DataTable } from '../../../components/ui/data-table';
import { Figures, RecordLink, ShowcaseHeader, StatusPill } from '../ui';
import { isLate, requiredFor, stateOf } from './rules';
import { STATE_TONES, useAuthority } from './use-authority';

/** The building completion certificate, which everything else leads to. */
export const COMPLETION = 'apv-045';

export function ReadinessPage() {
  const { t } = useTranslation('showcase-authority');
  const { approvals, format, title, day, company } = useAuthority();
  const needed = [
    ...requiredFor(COMPLETION, approvals),
    ...approvals.filter((each) => each.id === COMPLETION),
  ].sort(
    (a, b) =>
      Number(a.status === 'obtained') - Number(b.status === 'obtained') ||
      a.needed_day - b.needed_day,
  );
  const open = needed.filter((each) => each.status !== 'obtained');
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('readiness')} description={t('readinessHint')} />
      <Figures
        tiles={[
          {
            label: t('held'),
            value: format.number(needed.length - open.length),
            unit: t('ofTotal', { total: format.number(needed.length) }),
          },
          { label: t('stillOpen'), value: format.number(open.length) },
          { label: t('late'), value: format.number(open.filter(isLate).length) },
        ]}
      />
      {open.length > 0 && (
        <p>
          {t('missing', {
            count: open.length,
            total: format.number(open.length),
            names: open.map(title).join(t('listSeparator')),
          })}
        </p>
      )}
      <DataTable
        caption={t('readiness')}
        isCaptionHidden
        hasStickyFirstColumn
        rows={needed}
        getRowId={(each) => each.id}
        columns={[
          {
            key: 'title',
            header: t('approval'),
            cell: (each) => (
              <RecordLink to={`authority/register/${each.id}`}>{title(each)}</RecordLink>
            ),
          },
          {
            key: 'status',
            header: t('status'),
            cell: (each) => (
              <StatusPill tone={STATE_TONES[stateOf(each)]}>
                {t(`state.${stateOf(each)}`)}
              </StatusPill>
            ),
          },
          { key: 'by', header: t('obtainedBy'), cell: (each) => company(each.obtained_by) },
          {
            key: 'needed',
            header: t('neededBy'),
            cell: (each) => (each.status === 'obtained' ? '—' : day(each.needed_date)),
          },
        ]}
      />
    </div>
  );
}
