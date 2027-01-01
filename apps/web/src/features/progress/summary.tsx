import type { ProgressOverview } from '@pm/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';
import { BAND_TONE } from './band';
import { useProgressFormat } from './format';

/** Certified progress first and largest: a claim is the contractor's own statement. */
export function Summary({ overview }: { readonly overview: ProgressOverview }) {
  const { t } = useTranslation('progress');
  const format = useProgressFormat();
  const titleId = useId();
  const shown = (bp: number | null) => (bp === null ? t('noValue') : format.percent(bp));
  const figures = [
    { id: 'certified', value: shown(overview.certifiedBp) },
    { id: 'claimed', value: shown(overview.claimedBp) },
    { id: 'planned', value: shown(overview.plannedBp) },
    {
      id: 'difference',
      value:
        overview.svPoints === null
          ? t('noValue')
          : t('points', { value: format.points(overview.svPoints) }),
    },
  ] as const;

  return (
    <div aria-labelledby={titleId} role="group" className="mb-6 border-y border-divider py-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id={titleId} className="text-lg font-medium">
          {t('wholeProject')}
        </h2>
        {overview.band && (
          <Badge tone={BAND_TONE[overview.band]}>{t(`band.${overview.band}`)}</Badge>
        )}
        <span className="text-sm text-text-muted">
          {t('asOf', { date: format.date(overview.asOf) })}
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-4 md:grid-cols-4">
        {figures.map(({ id, value }) => (
          <div key={id}>
            <dt className="text-sm text-text-muted">{t(`figure.${id}`)}</dt>
            <dd
              className={`tabular-nums ${id === 'certified' ? 'text-3xl font-medium' : 'text-xl'}`}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
