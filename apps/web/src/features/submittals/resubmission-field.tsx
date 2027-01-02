import { useTranslation } from 'react-i18next';
import { TextField } from '../../components/ui';
import { RESUBMISSION_LIMIT_DAYS, uaeDateIn } from './resubmission';

/** The day by which what is sent back has to come again: a working day from tomorrow on. */
export function ResubmissionField({
  value,
  earliest,
  problem,
  isDisabled,
  onChange,
}: {
  readonly value: string;
  readonly earliest: string;
  readonly problem: 'sendAgainTooSoon' | 'sendAgainTooFar' | undefined;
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
      min={earliest}
      max={uaeDateIn(RESUBMISSION_LIMIT_DAYS)}
      value={value}
      disabled={isDisabled}
      error={problem ? t(`submittals.decision.${problem}`) : undefined}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  );
}
