import { DRAWING_CONTAINERS, DRAWING_TYPES } from '@pm/contracts';
import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, PHONE_QUERY, Select, TextField, useMediaQuery } from '../../components/ui';
import { DISCIPLINE_CODES, disciplineOf, DISCIPLINES } from './disciplines';
import { MAX_SEARCH_LENGTH, type RegisterFilters } from './register-filters';

/** Long enough that typing does not send a request per letter. */
const SEARCH_PAUSE_MS = 400;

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
    <div className="mb-4 flex flex-wrap items-center gap-2" data-testid="register-filters">
      <Search filters={filters} onChange={onChange} />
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

function Search({ filters, onChange }: FilterProps) {
  const { t } = useTranslation('document-control');
  const applied = filters.q ?? '';
  const [text, setText] = useState(applied);
  const [seen, setSeen] = useState(applied);
  // The address changed from elsewhere (back, "clear filters"): show what it says.
  if (seen !== applied) {
    setSeen(applied);
    if (text.trim() !== applied) setText(applied);
  }
  const send = useRef<() => void>(() => undefined);
  useEffect(() => {
    send.current = () => {
      if (text.trim() !== applied) onChange({ ...filters, q: text });
    };
  });
  useEffect(() => {
    const timer = setTimeout(() => {
      send.current();
    }, SEARCH_PAUSE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [text]);

  return (
    <form
      role="search"
      className="min-w-48 flex-1"
      onSubmit={(event: SyntheticEvent) => {
        event.preventDefault();
        send.current();
      }}
    >
      <TextField
        type="search"
        label={t('filter.search')}
        isLabelHidden
        placeholder={t('filter.search')}
        value={text}
        maxLength={MAX_SEARCH_LENGTH}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
    </form>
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
