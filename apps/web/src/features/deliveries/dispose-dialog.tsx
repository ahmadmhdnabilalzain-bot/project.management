import { disposeLineRequestSchema, DISPOSITIONS, type DisposeLineRequest } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextArea } from '../../components/ui';
import { CommandError } from './command-error';

/** What became of goods that failed their inspection. It cannot be taken back. */
export function DisposeDialog({
  isBusy,
  error,
  onClose,
  onDispose,
}: {
  readonly isBusy: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onDispose: (body: DisposeLineRequest) => void;
}) {
  const { t } = useTranslation('deliveries');
  const form = useId();
  const [disposition, setDisposition] = useState('');
  const [reason, setReason] = useState('');
  const parsed = disposeLineRequestSchema.safeParse({ disposition, reason: reason.trim() });

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    if (parsed.success) onDispose(parsed.data);
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('dispose.title')}
      footer={(dismiss) => (
        <>
          <Button variant="secondary" onClick={dismiss}>
            {t('close')}
          </Button>
          <Button type="submit" form={form} variant="danger" disabled={isBusy || !parsed.success}>
            {t('dispose.confirm')}
          </Button>
        </>
      )}
    >
      <form id={form} onSubmit={save} className="flex flex-col gap-3" noValidate>
        <Select
          label={t('dispose.what')}
          placeholder={t('form.choose')}
          value={disposition}
          options={DISPOSITIONS.map((value) => ({ value, label: t(`lineState.${value}`) }))}
          onChange={(event) => {
            setDisposition(event.target.value);
          }}
        />
        <TextArea
          label={t('dispose.reason')}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
      </form>
      <CommandError error={error} />
    </Dialog>
  );
}
