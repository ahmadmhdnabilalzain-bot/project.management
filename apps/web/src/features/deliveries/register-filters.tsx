import type { DeliveryChoices } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, Select, TextField } from '../../components/ui';
import { useNames } from './names';

const STANDINGS = ['expected', 'late', 'received', 'cancelled'] as const;
const APPROVALS = ['unlinked', 'linked'] as const;

/** What the register is narrowed to, as the fields hold it: empty means not narrowed. */
export interface RegisterFilter {
  readonly standing: '' | (typeof STANDINGS)[number];
  readonly holderOrgId: string;
  readonly packageId: string;
  readonly approvalState: '' | (typeof APPROVALS)[number];
  readonly from: string;
  readonly to: string;
}

export const NO_FILTER: RegisterFilter = {
  standing: '',
  holderOrgId: '',
  packageId: '',
  approvalState: '',
  from: '',
  to: '',
};

export const isNarrowed = (filter: RegisterFilter) => Object.values(filter).some(Boolean);

/** The list query of a filter. A late delivery is an expected one whose day has passed. */
export function queryOf({ standing, ...fields }: RegisterFilter): Record<string, string> {
  const set = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== ''));
  if (standing === '') return set;
  return standing === 'late' ? { ...set, late: 'true' } : { ...set, status: standing };
}

interface Props {
  readonly filter: RegisterFilter;
  /** What the caller's own list holds; a choice of one is no choice and is not shown. */
  readonly register: DeliveryChoices['register'] | undefined;
  readonly onChange: (filter: RegisterFilter) => void;
}

export function RegisterFilters({ filter, register, onChange }: Props) {
  const { t } = useTranslation('deliveries');
  const { name, path } = useNames();
  const set = (key: keyof RegisterFilter) => (event: { target: { value: string } }) => {
    onChange({ ...filter, [key]: event.target.value });
  };
  const holders = register?.holders ?? [];
  const workPackages = register?.workPackages ?? [];

  return (
    <div
      role="group"
      aria-label={t('filters.title')}
      className="mb-4 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3"
    >
      <Select
        label={t('filter')}
        value={filter.standing}
        placeholder={t('all')}
        options={STANDINGS.map((value) => ({ value, label: t(`standing.${value}`) }))}
        onChange={set('standing')}
      />
      {holders.length > 1 && (
        <Select
          label={t('filters.holder')}
          value={filter.holderOrgId}
          placeholder={t('filters.any')}
          options={holders.map((one) => ({ value: one.orgId, label: name(one) }))}
          onChange={set('holderOrgId')}
        />
      )}
      {workPackages.length > 1 && (
        <Select
          label={t('filters.work')}
          value={filter.packageId}
          placeholder={t('filters.any')}
          options={workPackages.map((one) => ({ value: one.id, label: path(one) }))}
          onChange={set('packageId')}
        />
      )}
      <Select
        label={t('filters.material')}
        value={filter.approvalState}
        placeholder={t('filters.any')}
        options={APPROVALS.map((value) => ({ value, label: t(`filters.approval.${value}`) }))}
        onChange={set('approvalState')}
      />
      <TextField type="date" label={t('filters.from')} value={filter.from} onChange={set('from')} />
      <TextField type="date" label={t('filters.to')} value={filter.to} onChange={set('to')} />
      {isNarrowed(filter) && (
        <Button
          variant="secondary"
          className="justify-self-start"
          onClick={() => {
            onChange(NO_FILTER);
          }}
        >
          {t('filters.clear')}
        </Button>
      )}
    </div>
  );
}
