import type { MaterialSample, MaterialSampleChoices } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { CheckBox } from './check-box';
import { useLocalName } from './names';

/** Where the material is used: the whole project, or the places ticked in the project's tree. */
export function LocationField({
  locations,
  truncated,
  saved,
  isWhole,
  chosen,
  onChange,
}: {
  readonly locations: MaterialSampleChoices['locations'];
  readonly truncated: boolean;
  readonly saved: MaterialSample['names']['usageLocations'];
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
  // Ticked places that are not among the choices stay in sight, so that they can be unticked.
  // A list that was cut short says nothing about whether such a place still exists.
  const unlisted = saved.filter(
    (place) => chosen.includes(place.id) && !locations.some(({ id }) => id === place.id),
  );
  const toggle = (id: string, checked: boolean) => {
    onChange({
      usageLocationNodeIds: checked ? [...chosen, id] : chosen.filter((other) => other !== id),
    });
  };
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
                  toggle(place.id, checked);
                }}
              />
            </li>
          ))}
          {unlisted.map((place) => (
            <li key={place.id}>
              <CheckBox
                label={truncated ? name(place) : t('sample.placeGone', { place: name(place) })}
                checked
                onChange={(checked) => {
                  toggle(place.id, checked);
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
