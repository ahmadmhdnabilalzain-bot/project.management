import {
  SAMPLE_KINDS,
  SAMPLE_SYSTEM_CODES,
  type MaterialSample,
  type MaterialSampleChoices,
} from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Select, TextField } from '../../components/ui';
import { CheckBox } from './check-box';
import { LocationField } from './location-field';
import { useLocalName } from './names';
import {
  CATEGORY_CODES,
  TEXT_FIELDS,
  type SampleErrorField,
  type SampleErrors,
  type SampleValues,
} from './sample-form';

const REQUIRED: ReadonlySet<string> = new Set(['manufacturer', 'model']);

export function SampleFields({
  values,
  errors,
  choices,
  savedPlaces,
  onChange,
}: {
  readonly values: SampleValues;
  readonly errors: SampleErrors;
  readonly choices: MaterialSampleChoices;
  /** The places the saved sample names, for those the choices no longer hold. */
  readonly savedPlaces: MaterialSample['names']['usageLocations'];
  readonly onChange: (change: Partial<SampleValues>) => void;
}) {
  const { t } = useTranslation('document-control');
  const name = useLocalName();
  const message = (field: SampleErrorField) => {
    const error = errors[field];
    return error ? t(`sample.formError.${error}`) : undefined;
  };
  const select = (
    field: 'categoryCode' | 'systemCode' | 'sampleKind' | 'responsibleOrganisationId',
    options: readonly { value: string; label: string }[],
  ) => (
    <Select
      label={t(`sample.field.${field}`)}
      value={values[field]}
      error={field === 'sampleKind' ? undefined : message(field)}
      required
      placeholder={t('sample.choose')}
      options={options}
      onChange={(event) => {
        onChange({ [field]: event.target.value });
      }}
    />
  );
  const category = (code: string) => ({
    value: code,
    label: CATEGORY_CODES.find((known) => known === code)
      ? t(`sample.category.${code as (typeof CATEGORY_CODES)[number]}`)
      : code,
  });
  const kept = values.categoryCode;
  const codes: readonly string[] = CATEGORY_CODES;

  return (
    <>
      {select(
        'categoryCode',
        [...codes, ...(kept !== '' && !codes.includes(kept) ? [kept] : [])].map(category),
      )}
      {select(
        'systemCode',
        SAMPLE_SYSTEM_CODES.map((value) => ({ value, label: t(`sample.system.${value}`) })),
      )}
      {select(
        'sampleKind',
        SAMPLE_KINDS.map((value) => ({ value, label: t(`sample.kind.${value}`) })),
      )}
      {select(
        'responsibleOrganisationId',
        choices.organisations.map((company) => ({ value: company.id, label: name(company) })),
      )}
      {TEXT_FIELDS.map((field) => (
        <TextField
          key={field}
          label={t(`sample.field.${field}`)}
          value={values[field]}
          error={message(field)}
          required={REQUIRED.has(field)}
          hint={field === 'materialNameEn' ? t('sample.nameHint') : undefined}
          maxLength={field === 'countryOfOrigin' ? 2 : 200}
          dir={field === 'materialNameAr' ? 'rtl' : 'auto'}
          onChange={(event) => {
            const typed = event.target.value;
            onChange({ [field]: field === 'countryOfOrigin' ? typed.toUpperCase() : typed });
          }}
        />
      ))}
      <LocationField
        locations={choices.locations}
        truncated={choices.truncated}
        saved={savedPlaces}
        isWhole={values.appliesProjectWide}
        chosen={values.usageLocationNodeIds}
        onChange={onChange}
      />
      {(['testCertificateExpected', 'photosPriceFreeConfirmed'] as const).map((field) => (
        <CheckBox
          key={field}
          label={t(`sample.field.${field}`)}
          checked={values[field]}
          onChange={(checked) => {
            onChange({ [field]: checked });
          }}
        />
      ))}
    </>
  );
}
