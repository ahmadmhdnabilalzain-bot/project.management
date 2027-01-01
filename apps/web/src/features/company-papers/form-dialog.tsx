import { useId, type SubmitEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState } from '../../components/ui';

/** A short form in a dialog. The server's refusal stays beside what was typed. */
export function FormDialog({
  title,
  description,
  submitLabel,
  isSaving,
  error,
  onSubmit,
  onClose,
  children,
}: {
  readonly title: string;
  readonly description?: string;
  readonly submitLabel: string;
  readonly isSaving: boolean;
  readonly error: unknown;
  readonly onSubmit: () => void;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation('company-papers');
  const form = useId();
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={title}
      {...(description === undefined ? {} : { description })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('paper.cancel')}
          </Button>
          <Button type="submit" form={form} disabled={isSaving}>
            {submitLabel}
          </Button>
        </>
      }
    >
      <form
        id={form}
        className="flex flex-col gap-3"
        onSubmit={(event: SubmitEvent) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        {children}
        {error !== null && error !== undefined && (
          <ErrorState
            title={t('failed')}
            description={t('notSaved')}
            error={error}
            headingLevel={3}
          />
        )}
      </form>
    </Dialog>
  );
}
