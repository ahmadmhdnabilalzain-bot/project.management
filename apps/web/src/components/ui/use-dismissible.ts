import { useEffect, useRef, useState, type RefObject } from 'react';

export interface Dismissible {
  readonly isOpen: boolean;
  readonly toggle: () => void;
  readonly close: () => void;
  /** Put on the element that holds both the trigger and the panel. */
  readonly containerRef: RefObject<HTMLDivElement | null>;
  /** Put on the trigger: Escape returns focus to it. */
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
}

/** Open/closed state for a disclosure panel that closes on Escape (focus returns to the trigger) and on an outside press. */
export function useDismissible(): Dismissible {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const closeOnOutsidePointer = (event: PointerEvent): void => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target))
        setIsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      setIsOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer);
      document.removeEventListener('keydown', closeOnEscape);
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
