import { INCIDENT_LIMITS } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, Select } from '../../components/ui';

/** One line per injured person: the company that employs them, and nothing else about them. */
export function InjuredFields({
  employers,
  companies,
  isTried,
  onChange,
}: {
  readonly employers: readonly string[];
  readonly companies: readonly { readonly value: string; readonly label: string }[];
  readonly isTried: boolean;
  readonly onChange: (employers: readonly string[]) => void;
}) {
  const { t } = useTranslation('incidents');
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="font-medium">{t('form.injured')}</legend>
      <p className="text-sm text-text-muted">{t('form.injuredHint')}</p>
      {employers.map((employer, index) => (
        // The list only grows and shrinks at known positions; a line has no identity of its own.
        <div key={index} className="flex items-end gap-2">
          <Select
            className="flex-1"
            label={t('form.employer', { number: index + 1 })}
            value={employer}
            error={isTried && employer === '' ? t('form.required') : undefined}
            placeholder={t('form.choose')}
            options={companies}
            onChange={(event) => {
              onChange(employers.map((one, at) => (at === index ? event.target.value : one)));
            }}
          />
          <Button
            variant="secondary"
            aria-label={t('form.removeInjured', { number: index + 1 })}
            onClick={() => {
              onChange(employers.filter((_, at) => at !== index));
            }}
          >
            {t('form.remove')}
          </Button>
        </div>
      ))}
      {employers.length < INCIDENT_LIMITS.cases && (
        <Button
          variant="secondary"
          className="self-start"
          onClick={() => {
            onChange([...employers, '']);
          }}
        >
          {t('form.addInjured')}
        </Button>
      )}
    </fieldset>
  );
}
