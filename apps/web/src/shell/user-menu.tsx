import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useDismissible } from '../components/ui';
import { useSession } from '../features/auth/use-session';

/** Disclosure-style account menu: a button that reveals "Sign out". Escape and outside clicks close it. */
export function UserMenu() {
  const { t } = useTranslation('shell');
  const { displayName, signOut } = useSession();
  const { isOpen, toggle, containerRef, triggerRef } = useDismissible();
  const panelId = useId();

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        className="flex min-h-9 items-center gap-2 rounded-control px-3 py-1.5 text-sm font-medium hover:bg-white/10"
        aria-expanded={isOpen}
        aria-controls={panelId}
        aria-label={t('userMenu.label', { name: displayName })}
        onClick={toggle}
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
          className="on-light absolute end-0 top-full z-10 mt-1 min-w-40 rounded-control border border-line bg-surface p-1 text-ink shadow-popover"
        >
          <button
            type="button"
            className="min-h-9 w-full rounded px-3 py-2 text-start hover:bg-surface-muted"
            onClick={signOut}
          >
            {t('userMenu.signOut')}
          </button>
        </div>
      )}
    </div>
  );
}
