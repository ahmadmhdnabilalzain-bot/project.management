/** The fields of one component of a build-up. */
import type { BoqComponentKind } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, Select, TextField } from '../../components/ui';
import { hasUplift, type Row, type RowFault } from './build-up-rows';

export function ComponentFields({
  number,
  row,
  kinds,
  faults,
  isReadOnly,
  onChange,
  onRemove,
}: {
  readonly number: number;
  readonly row: Row;
  readonly kinds: readonly BoqComponentKind[];
  readonly faults: readonly RowFault[];
  readonly isReadOnly: boolean;
  readonly onChange: (next: Row) => void;
  readonly onRemove: () => void;
}) {
  const { t } = useTranslation('boq');
  const text = (field: RowFault, label: string, isNumber = false) => (
    <TextField
      label={label}
      required
      readOnly={isReadOnly}
      {...(isNumber ? { inputMode: 'decimal' as const, dir: 'ltr' } : { dir: 'auto' })}
      value={row[field]}
      error={faults.includes(field) ? t(`rates.fault.${field}`) : undefined}
      onChange={(event) => {
        onChange({ ...row, [field]: event.target.value });
      }}
    />
  );
  return (
    <fieldset className="rounded-md border border-border p-3">
      <legend className="px-1 text-sm font-medium">{t('rates.component', { number })}</legend>
      <div className="grid gap-3 sm:grid-cols-3">
        <Select
          label={t('item.kind')}
          disabled={isReadOnly}
          value={row.kind}
          options={kinds.map((kind) => ({ value: kind, label: t(`rates.kind.${kind}`) }))}
          onChange={(event) => {
            onChange({ ...row, kind: event.target.value as BoqComponentKind });
          }}
        />
        <div className="sm:col-span-2">{text('name', t('rates.name'))}</div>
        {text('unit', t('item.unit'))}
        {text('quantity', t('rates.quantity'), true)}
        {text('cost', t('rates.cost'), true)}
        {hasUplift(row.kind) && (
          <TextField
            label={t(row.kind === 'labour' ? 'rates.burden' : 'rates.wastage')}
            readOnly={isReadOnly}
            inputMode="decimal"
            dir="ltr"
            value={row.uplift}
            error={faults.includes('uplift') ? t('rates.fault.uplift') : undefined}
            onChange={(event) => {
              onChange({ ...row, uplift: event.target.value });
            }}
          />
        )}
      </div>
      {!isReadOnly && (
        <Button
          variant="ghost"
          className="mt-2"
          aria-label={t('rates.removeNamed', { number })}
          onClick={onRemove}
        >
          {t('rates.remove')}
        </Button>
      )}
    </fieldset>
  );
}
