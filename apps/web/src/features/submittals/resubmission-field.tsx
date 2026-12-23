import { useTranslation } from 'react-i18next';
import { TextField } from '../../components/ui';
import { uaeDateIn } from './resubmission';

/** The day by which what is sent back has to come again: from tomorrow on. */
export function ResubmissionField({
  value,
  isTooSoon,
  isDisabled,
  onChange,
}: {
  readonly value: string;
  readonly isTooSoon: boolean;
  readonly isDisabled: boolean;
  readonly onChange: (value: string) => void;
}) {
  const { t } = useTranslation('document-control');
  return (
    <TextField
      className="mt-3"
      type="date"
      label={t('submittals.decision.sendAgainBy')}
      required
      min={uaeDateIn(1)}
      value={value}
      disabled={isDisabled}
      error={isTooSoon ? t('submittals.decision.sendAgainTooSoon') : undefined}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  );
}
