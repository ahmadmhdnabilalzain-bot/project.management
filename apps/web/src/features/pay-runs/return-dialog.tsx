import { MAX_RETURN_REASON } from '@pm/contracts';
import { useId, useState, type SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, TextArea } from '../../components/ui';

/** Sends a run back. What was typed stays beside the server's refusal. */
export function ReturnDialog({
  isSaving,
  error,
  onReturn,
  onClose,
}: {
  readonly isSaving: boolean;
  readonly error: unknown;
  readonly onReturn: (reason: string) => void;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('pay-runs');
  const form = useId();
  const [reason, setReason] = useState('');
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('return.title')}
      description={t('return.description')}
      footer={(dismiss) => (
        <>
          <Button variant="secondary" onClick={dismiss}>
            {t('return.cancel')}
          </Button>
          <Button type="submit" form={form} disabled={isSaving || reason.trim() === ''}>
            {t('return.confirm')}
          </Button>
        </>
      )}
    >
      <form
        id={form}
        className="flex flex-col gap-3"
        onSubmit={(event: SubmitEvent) => {
          event.preventDefault();
          onReturn(reason.trim());
        }}
      >
        <TextArea
          label={t('return.reason')}
          required
          maxLength={MAX_RETURN_REASON}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
        {error !== null && error !== undefined && (
          <ErrorState title={t('stepFailed')} error={error} headingLevel={3} />
        )}
      </form>
    </Dialog>
  );
}
