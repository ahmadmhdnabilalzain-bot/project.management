import type { MaterialSampleChoices } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { CheckBox } from './check-box';
import { useLocalName } from './names';

/** Where the material is used: the whole project, or the places ticked in the project's tree. */
export function LocationField({
  locations,
  truncated,
  isWhole,
  chosen,
  onChange,
}: {
  readonly locations: MaterialSampleChoices['locations'];
  readonly truncated: boolean;
  readonly isWhole: boolean;
  readonly chosen: readonly string[];
  readonly onChange: (change: {
    readonly appliesProjectWide?: boolean;
    readonly usageLocationNodeIds?: readonly string[];
  }) => void;
}) {
  const { t } = useTranslation('document-control');
  const name = useLocalName();
  const top = Math.min(...locations.map((place) => place.depth));
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-sm font-medium">{t('sample.field.usage')}</legend>
      <CheckBox
        label={t('sample.field.appliesProjectWide')}
        checked={isWhole}
        onChange={(appliesProjectWide) => {
          onChange({ appliesProjectWide });
        }}
      />
      {!isWhole && (
        <ul className="max-h-56 overflow-y-auto rounded-control border border-border px-3">
          {locations.map((place) => (
            // Indented as far as it lies under the first level.
            <li key={place.id} style={{ paddingInlineStart: `${String(place.depth - top)}rem` }}>
              <CheckBox
                label={name(place)}
                checked={chosen.includes(place.id)}
                onChange={(checked) => {
                  onChange({
                    usageLocationNodeIds: checked
                      ? [...chosen, place.id]
                      : chosen.filter((id) => id !== place.id),
                  });
                }}
              />
            </li>
          ))}
        </ul>
      )}
      {!isWhole && truncated && (
        <p className="text-sm text-text-muted">{t('sample.locationsTruncated')}</p>
      )}
    </fieldset>
  );
}
