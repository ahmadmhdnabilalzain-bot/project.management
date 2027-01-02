import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { CommandError, isOvertaken } from '../submittals/command-error';

/** Why a save was refused, and the way on when the record moved on while the form was open. */
export function SaveError({
  error,
  onTakeLatest,
}: {
  readonly error: unknown;
  /** Left out when the latest version no longer allows what the form does. */
  readonly onTakeLatest?: (() => void) | undefined;
}) {
  const { t } = useTranslation('decisions');
  return (
    <>
      <CommandError error={error} />
      {isOvertaken(error) && onTakeLatest && (
        <Button variant="secondary" onClick={onTakeLatest}>
          {t('takeLatest')}
        </Button>
      )}
    </>
  );
}
