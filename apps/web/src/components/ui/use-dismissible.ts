import { useEffect, useRef, useState, type RefObject } from 'react';
import { DIALOG_OPENING } from './dialog-events';

export interface Dismissible {
  readonly isOpen: boolean;
  readonly toggle: () => void;
  readonly close: () => void;
  /** Put on the element that holds both the trigger and the panel. */
  readonly containerRef: RefObject<HTMLDivElement | null>;
  /** Put on the trigger: Escape returns focus to it. */
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
}

/**
 * Open/closed state for a disclosure panel that closes on Escape (focus returns to the trigger), on
 * an outside press, and when a dialog opens over the page. Keys and presses in such a dialog are the
 * dialog's own.
 */
export function useDismissible(): Dismissible {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const isForADialog = (target: EventTarget | null): boolean => {
      const dialog = target instanceof Element ? target.closest('dialog[open]') : null;
      // A panel inside a dialog is that dialog's content, and answers as usual.
      return dialog !== null && !dialog.contains(containerRef.current);
    };
    const closeForDialog = (event: Event): void => {
      const container = containerRef.current;
      const dialog = (event as CustomEvent<Node>).detail;
      if (!container || container.contains(dialog)) return;
      // So that the dialog has the trigger, not a panel about to go, to give the focus back to.
      const focused = document.activeElement;
      if (focused === document.body || container.contains(focused)) triggerRef.current?.focus();
      setIsOpen(false);
    };
    const closeOnOutsidePointer = (event: PointerEvent): void => {
      if (isForADialog(event.target)) return;
      if (event.target instanceof Node && !containerRef.current?.contains(event.target))
        setIsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || isForADialog(event.target)) return;
      setIsOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    document.addEventListener('keydown', closeOnEscape);
    document.addEventListener(DIALOG_OPENING, closeForDialog);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer);
      document.removeEventListener('keydown', closeOnEscape);
      document.removeEventListener(DIALOG_OPENING, closeForDialog);
    };
  }, [isOpen]);

  return {
    isOpen,
    toggle: () => {
      setIsOpen((open) => !open);
    },
    close: () => {
      setIsOpen(false);
    },
    containerRef,
    triggerRef,
  };
}
