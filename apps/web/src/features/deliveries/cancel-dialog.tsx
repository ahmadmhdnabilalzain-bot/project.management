import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, TextArea } from '../../components/ui';
import { CommandError } from './command-error';

/** Why a delivery is no longer expected; it cannot be taken back. */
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
  const { t } = useTranslation('deliveries');
  const [reason, setReason] = useState('');
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('cancel.title')}
      footer={(dismiss) => (
        <>
          <Button variant="secondary" onClick={dismiss}>
            {t('close')}
          </Button>
          <Button
            variant="danger"
            disabled={reason.trim() === '' || isBusy}
            onClick={() => {
              onCancel(reason.trim());
            }}
          >
            {t('cancel.confirm')}
          </Button>
        </>
      )}
    >
      <TextArea
        label={t('cancel.reason')}
        value={reason}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
      <CommandError error={error} />
    </Dialog>
  );
}
