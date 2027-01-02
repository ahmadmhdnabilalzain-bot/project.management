import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog } from '../../components/ui';
import { ProblemText } from './problem-text';

export interface SavingProps {
  readonly isSaving: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
}

/** The frame of every dialog of the page: one form, Cancel and Save, and why a save failed. */
export function DialogFrame({
  title,
  saveLabel,
  isSaving,
  error,
  onClose,
  onSubmit,
  children,
}: SavingProps & {
  readonly title: string;
  readonly saveLabel?: string;
  readonly onSubmit: () => void;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation('emergency');
  const form = useId();
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={form} disabled={isSaving}>
            {saveLabel ?? t('save')}
          </Button>
        </>
      }
    >
      <form
        id={form}
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        {children}
        <ProblemText error={error} />
      </form>
    </Dialog>
  );
}
