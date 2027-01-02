import type { TransmittalAddressee, TransmittalChoices } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Select } from '../../components/ui';
import { useCompanyName } from './company-name';

export type Addressing = Readonly<Record<string, TransmittalAddressee['kind'] | ''>>;

export const addresseesOf = (addressing: Addressing): TransmittalAddressee[] =>
  Object.entries(addressing).flatMap(([participantId, kind]) =>
    kind === '' ? [] : [{ participantId, kind }],
  );

/** For each company: not addressed, addressed, or copied. */
export function AddresseeFields({
  companies,
  value,
  error,
  onChange,
}: {
  readonly companies: TransmittalChoices['addressees'];
  readonly value: Addressing;
  readonly error: string | undefined;
  readonly onChange: (next: Addressing) => void;
}) {
  const { t } = useTranslation('document-control');
  const nameOf = useCompanyName();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 font-medium">{t('transmittals.companies')}</legend>
      {error !== undefined && (
        <p role="alert" className="text-sm text-critical">
          {error}
        </p>
      )}
      {companies.length === 0 && <p className="text-sm">{t('transmittals.noCompanies')}</p>}
      {companies.map((company) => (
        <Select
          key={company.participantId}
          label={nameOf(company)}
          placeholder={t('transmittals.notAddressed')}
          options={[
            { value: 'to', label: t('transmittals.kind.to') },
            { value: 'cc', label: t('transmittals.kind.cc') },
          ]}
          value={value[company.participantId] ?? ''}
          onChange={(event) => {
            const kind = event.target.value;
            onChange({
              ...value,
              [company.participantId]: kind === 'to' || kind === 'cc' ? kind : '',
            });
          }}
        />
      ))}
    </fieldset>
  );
}
