import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSession } from '../features/auth/use-session';

/** Disclosure-style account menu: a button that reveals "Sign out". Escape and outside clicks close it. */
export function UserMenu() {
  const { t } = useTranslation('shell');
  const { displayName, signOut } = useSession();
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!isOpen) return;
    const closeOnOutsidePointer = (event: PointerEvent): void => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target))
        setIsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      setIsOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        className="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium hover:bg-white/10"
        aria-expanded={isOpen}
        aria-controls={panelId}
        aria-label={t('userMenu.label', { name: displayName })}
        onClick={() => {
          setIsOpen((open) => !open);
        }}
      >
        <span
          aria-hidden="true"
          className="grid size-7 place-items-center rounded-full bg-white/20"
        >
          {displayName.slice(0, 1).toUpperCase()}
        </span>
        <span>{displayName}</span>
      </button>
      {isOpen && (
        <div
          id={panelId}
          className="absolute end-0 top-full z-10 mt-1 min-w-40 rounded-md border border-line bg-surface p-1 text-ink shadow-lg"
        >
          <button
            type="button"
            className="w-full rounded px-3 py-2 text-start hover:bg-surface-muted"
            onClick={signOut}
          >
            {t('userMenu.signOut')}
          </button>
        </div>
      )}
    </div>
  );
}
