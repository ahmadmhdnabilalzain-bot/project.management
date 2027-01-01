import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState } from '../../components/ui';

/** A step that takes something away: one plain sentence, then the verb. */
export function ConfirmDialog({
  title,
  body,
  verb,
  error,
  isPending,
  onConfirm,
  onClose,
}: {
  readonly title: string;
  readonly body: string;
  readonly verb: string;
  readonly error: unknown;
  readonly isPending: boolean;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('setup');
  return (
    <Dialog
      isOpen
      title={title}
      description={body}
      onClose={onClose}
      isDismissible={!isPending}
      footer={
        <>
          {/* Focus starts on the way out. */}
          <Button variant="secondary" data-autofocus onClick={onClose} disabled={isPending}>
            {t('actions.cancel')}
          </Button>
          <Button variant="danger" isLoading={isPending} onClick={onConfirm}>
            {verb}
          </Button>
        </>
      }
    >
      {error !== null && <ErrorState title={t('failed')} error={error} headingLevel={3} />}
    </Dialog>
  );
}
