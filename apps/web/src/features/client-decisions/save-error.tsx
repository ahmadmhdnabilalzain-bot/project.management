import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { CommandError, isOvertaken } from '../submittals/command-error';

/** Why a save was refused, and the way on when the record moved on while the form was open. */
export function SaveError({
  error,
  onTakeLatest,
}: {
  readonly error: unknown;
  readonly onTakeLatest: () => void;
}) {
  const { t } = useTranslation('decisions');
  return (
    <>
      <CommandError error={error} />
      {isOvertaken(error) && (
        <Button variant="secondary" onClick={onTakeLatest}>
          {t('takeLatest')}
        </Button>
      )}
    </>
  );
}
