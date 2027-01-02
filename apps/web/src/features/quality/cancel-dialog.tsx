import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, TextArea } from '../../components/ui';
import { CommandError } from './command-error';

/** Why a request is called off; it cannot be taken back. */
export function CancelDialog({
  isBusy,
  error,
  onClose,
  onCancel,
}: {
  readonly isBusy: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onCancel: (reason: string) => void;
}) {
  const { t } = useTranslation('quality');
  const [reason, setReason] = useState('');
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('inspection.cancelTitle')}
      description={t('inspection.cancelReadBy')}
      footer={(dismiss) => (
        <>
          <Button variant="secondary" onClick={dismiss}>
            {t('inspection.close')}
          </Button>
          <Button
            variant="danger"
            disabled={reason.trim() === '' || isBusy}
            onClick={() => {
              onCancel(reason.trim());
            }}
          >
            {t('inspection.cancel')}
          </Button>
        </>
      )}
    >
      <TextArea
        label={t('inspection.cancelReason')}
        value={reason}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
      <CommandError error={error} />
    </Dialog>
  );
}
