import { useEffect, useId, useRef, useState, type SubmitEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState } from '../../components/ui';

/**
 * A short form in a dialog. The server's refusal stays beside what was typed, and what was typed
 * is not dropped without a question: not by Escape, a click beside the dialog, or a reload.
 */
export function FormDialog({
  title,
  description,
  submitLabel,
  isSaving,
  error,
  onSubmit,
  onClose,
  isBlocked = false,
  children,
}: {
  readonly title: string;
  readonly description?: string;
  readonly submitLabel: string;
  readonly isSaving: boolean;
  readonly error: unknown;
  readonly onSubmit: () => void;
  readonly onClose: () => void;
  /** Saving is held back until something in the form is decided. */
  readonly isBlocked?: boolean;
  readonly children?: ReactNode;
}) {
  const { t } = useTranslation('company-papers');
  const form = useId();
  const [isTyped, setTyped] = useState(false);
  const [isAsking, setAsking] = useState(false);
  const keepEditing = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isTyped) return;
    const hold = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', hold);
    return () => {
      window.removeEventListener('beforeunload', hold);
    };
  }, [isTyped]);
  useEffect(() => {
    if (isAsking) keepEditing.current?.focus();
  }, [isAsking]);

  /** Escape, the backdrop, the close button and Cancel all come here. */
  const leave = () => {
    if (!isTyped) onClose();
    else setAsking(!isAsking);
  };

  return (
    <Dialog
      isOpen
      onClose={leave}
      title={title}
      {...(description === undefined ? {} : { description })}
      footer={
        isAsking ? (
          <>
            <Button key="discard" variant="secondary" onClick={onClose}>
              {t('paper.discard')}
            </Button>
            <Button
              key="keep"
              ref={keepEditing}
              onClick={() => {
                setAsking(false);
              }}
            >
              {t('paper.keepEditing')}
            </Button>
          </>
        ) : (
          <>
            <Button key="cancel" variant="secondary" onClick={leave}>
              {t('paper.cancel')}
            </Button>
            <Button key="save" type="submit" form={form} disabled={isSaving || isBlocked}>
              {submitLabel}
            </Button>
          </>
        )
      }
    >
      <form
        id={form}
        className="flex flex-col gap-3"
        onChange={() => {
          setTyped(true);
        }}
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
      {isAsking && (
        <p role="alert" className="font-medium">
          {t('paper.discardAsk')}
        </p>
      )}
    </Dialog>
  );
}
