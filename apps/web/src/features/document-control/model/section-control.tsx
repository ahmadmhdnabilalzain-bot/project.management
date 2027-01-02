import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Select } from '../../../components/ui';
import { useFormatters } from '../../../i18n/use-formatters';
import { sectionRange, type Axis, type Bounds, type Cut } from './model-tools';

/** Height first: it is the cut a site asks for. */
const AXES: readonly Axis[] = ['y', 'x', 'z'];

/** Where the model is cut open. A new cut starts at the far side, so that nothing jumps. */
export function SectionControl({
  bounds,
  cut,
  onCut,
}: {
  readonly bounds: Bounds;
  readonly cut: Cut | undefined;
  readonly onCut: (cut: Cut | undefined) => void;
}) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const slider = useId();
  const range = cut && sectionRange(bounds, cut.axis);
  const metres = (value: number) => format.number(value, { maximumFractionDigits: 2 });

  return (
    <div className="rounded-card border border-border p-4">
      <Select
        label={t('model.section.label')}
        value={cut?.axis ?? ''}
        placeholder={t('model.section.none')}
        options={AXES.map((axis) => ({ value: axis, label: t(`model.section.${axis}`) }))}
        onChange={(event) => {
          const axis = AXES.find((known) => known === event.target.value);
          onCut(axis && { axis, value: sectionRange(bounds, axis).to });
        }}
      />
      {cut && range && (
        <div className="mt-3">
          <label htmlFor={slider}>{t('model.section.position')}</label>
          <input
            id={slider}
            type="range"
            className="block min-h-11 w-full"
            min={range.from}
            max={range.to}
            step="any"
            value={cut.value}
            aria-valuetext={t('model.section.at', {
              at: metres(cut.value - range.from),
              span: metres(range.to - range.from),
            })}
            onChange={(event) => {
              onCut({ axis: cut.axis, value: Number(event.target.value) });
            }}
          />
          <p className="text-text-muted">
            {t('model.section.at', {
              at: metres(cut.value - range.from),
              span: metres(range.to - range.from),
            })}
          </p>
        </div>
      )}
    </div>
  );
}
