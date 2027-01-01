import { useEffect, useRef, useState, type SyntheticEvent } from 'react';

/**
 * Asks before a person's entries are thrown away by Escape, the backdrop or the close button.
 * An entry counts while its field is still there: what was sent, and left the page, is not lost.
 * A dialog that is one step of several also says what the other steps hold (`hasEntries`).
 */
export function useDiscardGuard({
  isOpen,
  isOn,
  hasEntries,
  onClose,
}: {
  readonly isOpen: boolean;
  readonly isOn: boolean;
  readonly hasEntries: boolean;
  readonly onClose: () => void;
}) {
  const changed = useRef(new Set<Element>());
  const last = useRef<HTMLElement>(null);
  const [isAsking, setAsking] = useState(false);
  const [wasOpen, setWasOpen] = useState(isOpen);

  // The next opening starts clean.
  if (wasOpen !== isOpen) {
    setWasOpen(isOpen);
    setAsking(false);
  }

  // Nothing of a closed dialog is kept: not the fields, and not the elements in memory.
  useEffect(() => {
    if (isOpen) return;
    changed.current.clear();
    last.current = null;
  }, [isOpen]);

  const holdsEntries = () =>
    isOn && (hasEntries || [...changed.current].some((field) => field.isConnected));

  return {
    isAsking,
    holdsEntries,
    ask: () => {
      setAsking(true);
    },
    /** For the dialog's `onChange`, which the fields' changes bubble to. */
    note: (event: SyntheticEvent) => {
      if (event.target instanceof HTMLElement) {
        changed.current.add(event.target);
        last.current = event.target;
      }
    },
    dismiss: () => {
      if (holdsEntries()) setAsking(true);
      else onClose();
    },
    keep: () => {
      setAsking(false);
      last.current?.focus();
    },
    discard: onClose,
  };
}
