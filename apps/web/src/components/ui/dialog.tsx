import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CloseIcon } from './icons';
import { IconButton } from './icon-button';

export interface DialogProps {
  readonly isOpen: boolean;
  /** Called for Escape, the close button and a click on the backdrop. The caller owns `isOpen`. */
  readonly onClose: () => void;
  /** Names the dialog (`aria-labelledby`). */
  readonly title: string;
  readonly description?: string;
  readonly children?: ReactNode;
  /** Buttons for the dialog's actions, laid out at the inline end. */
  readonly footer?: ReactNode;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A modal built on the native `<dialog>`: `showModal()` makes the rest of the page inert (the
 * focus trap) and gives Escape, and `aria-modal` semantics. We add what it does not guarantee:
 * focus moves into the dialog, and returns to the opener when it closes.
 */
export function Dialog({ isOpen, onClose, title, description, children, footer }: DialogProps) {
  const { t } = useTranslation('ui');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !isOpen) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    if (!dialog.contains(document.activeElement)) {
      dialog.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    }
    return () => {
      dialog.close();
      opener?.focus();
    };
  }, [isOpen]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      className="m-auto w-[min(32rem,calc(100%-2rem))] rounded-card border border-line bg-surface p-0 text-ink shadow-popover backdrop:bg-black/50"
      onCancel={(event) => {
        // Keep `isOpen` the single source of truth instead of letting the browser close it.
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose();
      }}
    >
      {isOpen && (
        <div className="flex flex-col gap-4 p-6">
          <div className="flex items-start justify-between gap-3">
            <h2 id={titleId} className="text-xl font-semibold">
              {title}
            </h2>
            <IconButton label={t('close')} icon={<CloseIcon />} onClick={onClose} />
          </div>
          {description && (
            <p id={descriptionId} className="text-ink-muted">
              {description}
            </p>
          )}
          {children}
          {footer && <div className="flex flex-wrap justify-end gap-2">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}
