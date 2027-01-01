import { useId, type ReactNode, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog } from '../../components/ui';
import { CommandError } from './commands';

/** One question in a window: its fields, why it was refused, and the button that sends it. */
export function FormDialog({
  title,
  description,
  confirm,
  isSending,
  error,
  onClose,
  onSubmit,
  children,
}: {
  readonly title: string;
  readonly description?: string;
  readonly confirm: string;
  readonly isSending: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onSubmit: () => void;
  readonly children?: ReactNode;
}) {
  const { t } = useTranslation('handover');
  const form = useId();
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    onSubmit();
  };
  return (
    <Dialog
      isOpen
      title={title}
      {...(description === undefined ? {} : { description })}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={isSending}>
            {confirm}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-4">
        {children}
        <CommandError error={error} />
      </form>
    </Dialog>
  );
}
