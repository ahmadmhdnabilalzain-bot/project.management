/** What was measured on the page, in words and figures: the sheet's drawing said for everyone. */
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button } from '../../../components/ui';
import { useFormatters } from '../../../i18n/use-formatters';
import type { Measure } from './use-measure';

export function MeasureList({ measure }: { readonly measure: Measure }) {
  const { t } = useTranslation('boq');
  const { locale } = useFormatters();
  const { measurements, data } = measure;
  // The list is on the page and beside the sheet when it fills the window.
  const heading = useId();
  const figure = new Intl.NumberFormat(locale, { maximumFractionDigits: 4 });

  return (
    <section aria-labelledby={heading} className="flex flex-col gap-3">
      <h2 id={heading} className="font-medium">
        {t('measure.onPage', { page: measure.page })}
      </h2>
      {/* Here and not over the sheet: a phone opens the sheet only when asked. */}
      {data?.isSuperseded && (
        <p role="alert" className="rounded-md border border-border bg-surface-2 p-3 text-sm">
          {t('measure.superseded')}
        </p>
      )}
      {data?.size === null && (
        <p role="status" className="text-sm">
          {t('measure.notReady')}
        </p>
      )}
      <p className="text-sm text-text-muted">
        {data?.scale
          ? data.scale.ratio !== null
            ? t('measure.scaleRatio', { ratio: figure.format(data.scale.ratio) })
            : t('measure.scaleDistance', {
                metres: figure.format((data.scale.distanceMm ?? 0) / 1000),
              })
          : t('measure.noScale')}
      </p>
      {measurements.length === 0 ? (
        <p className="text-sm">{t('measure.none')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-divider">
          {measurements.map((each) => (
            <li key={each.id} className="flex flex-col gap-1 py-2">
              <p className="flex flex-wrap items-baseline justify-between gap-2">
                <span dir="auto" className="min-w-0 break-words font-medium">
                  {each.label}
                </span>
                <span className="numbers">
                  <bdi>
                    {figure.format(Number(each.value))} {t(`measure.unit.${each.unit}`)}
                  </bdi>
                </span>
              </p>
              <p className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
                {each.isDeduction && <Badge>{t('measure.deducted')}</Badge>}
                <span>
                  {each.item
                    ? t('measure.forItem', { item: each.item.itemNo })
                    : t('measure.noItem')}
                </span>
              </p>
              <p className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  aria-pressed={measure.chosenId === each.id}
                  aria-label={t('measure.showNamed', { label: each.label })}
                  onClick={() => {
                    measure.show(each);
                  }}
                >
                  {t('measure.show')}
                </Button>
                {measure.mayMeasure && (
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={t('measure.editNamed', { label: each.label })}
                    onClick={() => {
                      measure.change.reset();
                      measure.setAsking({ kind: 'edit', measurement: each });
                    }}
                  >
                    {t('item.editShort')}
                  </Button>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
