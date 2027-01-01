import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cx } from './class-names';
import { DIALOG_OPENING } from './dialog-events';
import { DiscardQuestion } from './discard-question';
import { CloseIcon } from './icons';
import { IconButton } from './icon-button';
import { useDiscardGuard } from './use-discard-guard';

export interface DialogProps {
  readonly isOpen: boolean;
  /** Called for Escape, the close button and a click on the backdrop. The caller owns `isOpen`. */
  readonly onClose: () => void;
  /** Names the dialog (`aria-labelledby`). */
  readonly title: string;
  readonly description?: string;
  readonly children?: ReactNode;
  /**
   * Buttons for the dialog's actions, the main one last: at the inline end, or stacked at full
   * width with the main one on top on a narrow screen. `data-autofocus` marks where focus starts.
   * A button that only closes takes `dismiss`, which asks before entries are thrown away.
   */
  readonly footer?: ReactNode | ((dismiss: () => void) => ReactNode);
  /**
   * `false` while closing could not stop what is under way: no close button, and Escape and the
   * backdrop do nothing. Say in the dialog what is happening, and give a way out if it stalls.
   */
  readonly isDismissible?: boolean;
  /**
   * Its fields take effect as they change (filters), so closing loses nothing. Otherwise Escape, the
   * backdrop and the close button ask before what was entered is thrown away.
   */
  readonly appliesAtOnce?: boolean;
  /** Something the person entered is held outside this dialog's fields, by an earlier step. */
  readonly hasEntries?: boolean;
  /** `wide` is for a picture or a drawing. */
  readonly size?: 'normal' | 'wide';
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Focus goes to what the dialog marks for it, and otherwise to its first control. */
function focusInside(dialog: HTMLDialogElement) {
  const wanted = dialog.querySelector<HTMLElement>('[data-autofocus]');
  if (wanted) wanted.focus();
  else if (!dialog.contains(document.activeElement)) {
    dialog.querySelector<HTMLElement>(FOCUSABLE)?.focus();
  }
}

/**
 * A modal built on the native `<dialog>`: `showModal()` makes the rest of the page inert (the
 * focus trap) and gives Escape, and `aria-modal` semantics. We add what it does not guarantee:
 * focus moves into the dialog, and returns to the opener when it closes.
 */
export function Dialog({
  isOpen,
  onClose,
  title,
  description,
  children,
  footer,
  isDismissible = true,
  appliesAtOnce = false,
  hasEntries = false,
  size = 'normal',
}: DialogProps) {
  const { t } = useTranslation('ui');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const guard = useDiscardGuard({ isOpen, isOn: !appliesAtOnce, hasEntries, onClose });
  const wasAsking = useRef(false);
  const buttons = typeof footer === 'function' ? footer(guard.dismiss) : footer;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !isOpen) return;
    document.dispatchEvent(new CustomEvent(DIALOG_OPENING, { detail: dialog }));
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    focusInside(dialog);
    return () => {
      dialog.close();
      opener?.focus();
    };
  }, [isOpen]);

  // The question took the focus with it: with no field to go back to, it stays in the dialog.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (
      wasAsking.current &&
      !guard.isAsking &&
      dialog &&
      !dialog.contains(document.activeElement)
    ) {
      focusInside(dialog);
    }
    wasAsking.current = guard.isAsking;
  }, [guard.isAsking]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      className={cx(
        'm-auto rounded-card border border-card-line bg-raised p-0 text-text shadow-elev-3 backdrop:bg-scrim/50',
        size === 'wide' ? 'w-[min(64rem,calc(100%-2rem))]' : 'w-[min(32rem,calc(100%-2rem))]',
      )}
      onCancel={(event) => {
        // Keep `isOpen` the single source of truth instead of letting the browser close it.
        event.preventDefault();
        if (isDismissible) guard.dismiss();
      }}
      onChange={guard.note}
      // A browser closes the dialog on a repeated Escape without asking: put it back.
      onClose={() => {
        const dialog = dialogRef.current;
        if (!isOpen || !dialog || dialog.open) return;
        if (isDismissible && !guard.holdsEntries()) return;
        dialog.showModal();
        if (isDismissible) guard.ask();
      }}
      onClick={(event) => {
        if (isDismissible && event.target === dialogRef.current) guard.dismiss();
      }}
    >
      {isOpen && (
        <div className="flex flex-col gap-4 p-6">
          <div className="flex items-start justify-between gap-3">
            <h2 id={titleId} className="text-xl">
              {title}
            </h2>
            {/* Pulled into the margin, so that the 44 px target centres on the title's first line. */}
            {isDismissible && (
              <IconButton
                label={t('close')}
                icon={<CloseIcon />}
                onClick={guard.dismiss}
                className="-my-2 -me-2 shrink-0"
              />
            )}
          </div>
          {description && (
            <p id={descriptionId} className="text-text-muted">
              {description}
            </p>
          )}
          {children}
          {guard.isAsking && isDismissible ? (
            <DiscardQuestion onKeep={guard.keep} onDiscard={guard.discard} />
          ) : (
            buttons && (
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
                {buttons}
              </div>
            )
          )}
        </div>
      )}
    </dialog>
  );
}
