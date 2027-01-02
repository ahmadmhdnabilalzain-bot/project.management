import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/ui';
import { useFormatters } from '../../../i18n/use-formatters';
import { distanceBetween, type Point } from './model-tools';

export function MeasurePanel({
  points,
  onToggle,
  onCentre,
}: {
  readonly points: readonly Point[] | undefined;
  readonly onToggle: () => void;
  /** The way to a point without a pointer: move the model, then take what is in the middle. */
  readonly onCentre: () => void;
}) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const [from, to] = points ?? [];

  return (
    <div className="rounded-card border border-border p-4">
      <Button
        variant={points ? 'primary' : 'secondary'}
        size="sm"
        aria-pressed={points !== undefined}
        onClick={onToggle}
      >
        {t('model.measure.open')}
      </Button>
      {points && (
        <>
          <div role="status" className="mt-2">
            {from && to ? (
              <>
                <p className="font-semibold">
                  {t('model.measure.distance', {
                    metres: format.number(distanceBetween(from, to), { maximumFractionDigits: 2 }),
                  })}
                </p>
                <p>{t('model.measure.notSurveyed')}</p>
                <p className="text-text-muted">{t('model.measure.again')}</p>
              </>
            ) : (
              <p>{t(from ? 'model.measure.second' : 'model.measure.first')}</p>
            )}
          </div>
          <Button variant="secondary" size="sm" className="mt-2" onClick={onCentre}>
            {t('model.measure.centre')}
          </Button>
        </>
      )}
    </div>
  );
}
