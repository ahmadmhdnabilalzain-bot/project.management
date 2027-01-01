import { DRAWING_CONTAINERS, DRAWING_TYPES } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, PHONE_QUERY, Select, useMediaQuery } from '../../components/ui';
import { cx } from '../../components/ui/class-names';
import { STICKY_TOOLS } from '../../components/ui/sticky-tools';
import { DISCIPLINE_CODES, disciplineOf, DISCIPLINES } from './disciplines';
import type { RegisterFilters } from './register-filters';
import { SearchField } from './search-field';

interface FilterProps {
  readonly filters: RegisterFilters;
  readonly onChange: (next: RegisterFilters) => void;
}

/** Search and filters in one row; on a phone the filters open in a sheet. */
export function RegisterFilterBar({ filters, onChange }: FilterProps) {
  const { t } = useTranslation('document-control');
  const isPhone = useMediaQuery(PHONE_QUERY);
  const [isOpen, setOpen] = useState(false);
  const active = [filters.disciplineCode, filters.drawingType, filters.container].filter(
    (value) => value !== undefined,
  ).length;
  const close = () => {
    setOpen(false);
  };

  return (
    <div
      className={cx('mb-4 flex flex-wrap items-center gap-2', STICKY_TOOLS)}
      data-testid="register-filters"
    >
      <SearchField
        label={t('filter.search')}
        applied={filters.q ?? ''}
        onApply={(q) => {
          onChange({ ...filters, q });
        }}
      />
      {isPhone ? (
        <>
          <Button
            variant="secondary"
            onClick={() => {
              setOpen(true);
            }}
          >
            {active > 0 ? t('filter.openCount', { count: active }) : t('filter.open')}
          </Button>
          <Dialog
            isOpen={isOpen}
            title={t('filter.open')}
            onClose={close}
            appliesAtOnce
            footer={<Button onClick={close}>{t('filter.done')}</Button>}
          >
            <Selects filters={filters} onChange={onChange} />
          </Dialog>
        </>
      ) : (
        <Selects filters={filters} onChange={onChange} isInline />
      )}
    </div>
  );
}

/** Each select applies at once. */
function Selects({
  filters,
  onChange,
  isInline = false,
}: FilterProps & { readonly isInline?: boolean }) {
  const { t } = useTranslation('document-control');
  const shared = { isLabelHidden: isInline, className: isInline ? 'w-44' : '' };
  // Any code of a discipline we know shows as that discipline, which is what is asked for.
  const known = filters.disciplineCode && disciplineOf(filters.disciplineCode);
  const code = known ? DISCIPLINE_CODES[known][0] : filters.disciplineCode;

  return (
    <div className={isInline ? 'contents' : 'flex flex-col gap-3'}>
      <Select
        {...shared}
        label={t('filter.discipline')}
        value={code ?? ''}
        placeholder={t('filter.allDisciplines')}
        options={[
          ...DISCIPLINES.map((key) => ({
            value: DISCIPLINE_CODES[key][0],
            label: t(`discipline.${key}`),
          })),
          // A code from a shared address that the map does not hold stays selected.
          ...(code !== undefined && !known ? [{ value: code, label: code }] : []),
        ]}
        onChange={(event) => {
          onChange({ ...filters, disciplineCode: event.target.value });
        }}
      />
      <Select
        {...shared}
        label={t('filter.type')}
        value={filters.drawingType ?? ''}
        placeholder={t('filter.allTypes')}
        options={DRAWING_TYPES.map((value) => ({ value, label: t(`type.${value}`) }))}
        onChange={(event) => {
          onChange({
            ...filters,
            drawingType: event.target.value as RegisterFilters['drawingType'],
          });
        }}
      />
      <Select
        {...shared}
        label={t('filter.status')}
        value={filters.container ?? ''}
        placeholder={t('filter.allStatuses')}
        options={DRAWING_CONTAINERS.map((value) => ({ value, label: t(`container.${value}`) }))}
        onChange={(event) => {
          onChange({ ...filters, container: event.target.value as RegisterFilters['container'] });
        }}
      />
    </div>
  );
}
