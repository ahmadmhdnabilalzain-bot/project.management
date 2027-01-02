import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Dialog } from '../../components/ui';
import { CommandError } from '../submittals/command-error';

/**
 * Why a save was refused. Only a conflict is cured by reading the draft again, and that drops
 * what was typed, so it is asked first.
 */
export function SaveFailure({
  error,
  isDirty,
  onReload,
}: {
  readonly error: Error;
  readonly isDirty: boolean;
  readonly onReload: () => void;
}) {
  const { t } = useTranslation('document-control');
  const [isAsking, setAsking] = useState(false);
  const isConflict = error instanceof ApiError && error.status === 409;

  return (
    <div className="flex flex-col items-start gap-2">
      <CommandError error={error} />
      {isConflict && (
        <Button
          variant="secondary"
          onClick={() => {
            if (isDirty) setAsking(true);
            else onReload();
          }}
        >
          {t('requirements.reload')}
        </Button>
      )}
      {isAsking && (
        <Dialog
          isOpen
          title={t('requirements.reloadTitle')}
          onClose={() => {
            setAsking(false);
          }}
          footer={
            <>
              <Button variant="danger" onClick={onReload}>
                {t('requirements.leave.discard')}
              </Button>
              <Button
                variant="secondary"
                data-autofocus
                onClick={() => {
                  setAsking(false);
                }}
              >
                {t('requirements.leave.stay')}
              </Button>
            </>
          }
        />
      )}
    </div>
  );
}
