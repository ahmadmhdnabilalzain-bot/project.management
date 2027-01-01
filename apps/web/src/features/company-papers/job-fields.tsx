import {
  PERSON_EMIRATE_PROFILES,
  RESIDENCY_REGIMES,
  type PersonRecordResponse,
} from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Select } from '../../components/ui';
import { usePaperWords } from './words';

/** What the form holds: a rule set not chosen yet is `''`, never a guess. */
export interface Job {
  readonly staffRoleId: string;
  readonly emirateProfile: NonNullable<PersonRecordResponse['emirateProfile']> | '';
  readonly residencyRegime: NonNullable<PersonRecordResponse['residencyRegime']> | '';
}

export const isComplete = (job: Job) =>
  job.staffRoleId !== '' && job.emirateProfile !== '' && job.residencyRegime !== '';

/** What only the holder knows of a person: the job, and the rules that follow from it. */
export function JobFields({
  job,
  onChange,
  isMissing,
  employer,
}: {
  readonly job: Job;
  readonly onChange: (job: Job) => void;
  readonly isMissing: boolean;
  readonly employer?: { readonly value: string; readonly onChange: (id: string) => void };
}) {
  const { t } = useTranslation('company-papers');
  const words = usePaperWords();
  return (
    <>
      {employer && words.currentCompanies.length > 1 && (
        <Select
          label={t('people.company')}
          value={employer.value}
          options={words.currentCompanies.map((company) => ({
            value: company.organisationId,
            label: words.companyName(company.organisationId),
          }))}
          onChange={(event) => {
            employer.onChange(event.target.value);
          }}
        />
      )}
      <Select
        label={t('people.job')}
        required
        placeholder={t('choose')}
        value={job.staffRoleId}
        error={isMissing && job.staffRoleId === '' ? t('required') : undefined}
        options={words.roles.map((role) => ({ value: role.id, label: words.named(role) }))}
        onChange={(event) => {
          onChange({ ...job, staffRoleId: event.target.value });
        }}
      />
      <Select
        label={t('person.profile')}
        required
        placeholder={t('choose')}
        value={job.emirateProfile}
        error={isMissing && job.emirateProfile === '' ? t('required') : undefined}
        options={PERSON_EMIRATE_PROFILES.map((value) => ({
          value,
          label: t(`person.profiles.${value}`),
        }))}
        onChange={(event) => {
          onChange({ ...job, emirateProfile: event.target.value as Job['emirateProfile'] });
        }}
      />
      <Select
        label={t('person.regime')}
        required
        placeholder={t('choose')}
        value={job.residencyRegime}
        error={isMissing && job.residencyRegime === '' ? t('required') : undefined}
        options={RESIDENCY_REGIMES.map((value) => ({
          value,
          label: t(`person.regimes.${value}`),
        }))}
        onChange={(event) => {
          onChange({ ...job, residencyRegime: event.target.value as Job['residencyRegime'] });
        }}
      />
    </>
  );
}
