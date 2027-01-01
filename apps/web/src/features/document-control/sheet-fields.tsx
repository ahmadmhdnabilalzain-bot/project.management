import { useTranslation } from 'react-i18next';
import { TextField } from '../../components/ui';
import type { SheetFields } from './use-upload-drawings';

export const NO_SHEET_FIELDS: SheetFields = { number: '', revision: '' };

/** What is printed on the sheet, for those who ask for it by that. Both may be left empty. */
export function SheetFieldInputs({
  value,
  isDisabled,
  onChange,
}: {
  readonly value: SheetFields;
  readonly isDisabled: boolean;
  readonly onChange: (value: SheetFields) => void;
}) {
  const { t } = useTranslation('document-control');
  return (
    <div className="grid w-full max-w-xl gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <TextField
        label={t('add.sheetNumber')}
        dir="ltr"
        maxLength={60}
        value={value.number}
        disabled={isDisabled}
        onChange={(event) => {
          onChange({ ...value, number: event.target.value });
        }}
      />
      <TextField
        label={t('add.sheetRevision')}
        dir="ltr"
        maxLength={20}
        value={value.revision}
        disabled={isDisabled}
        onChange={(event) => {
          onChange({ ...value, revision: event.target.value });
        }}
      />
    </div>
  );
}
