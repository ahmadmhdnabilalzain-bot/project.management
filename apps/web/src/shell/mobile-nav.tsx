import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { MenuIcon, useDismissible } from '../components/ui';
import { NavList } from './nav-list';

/** The menu of a narrow screen: one button in the top bar that opens the same links. */
export function MobileNav() {
  const { t } = useTranslation('shell');
  const { isOpen, toggle, close, containerRef, triggerRef } = useDismissible();
  const panelId = useId();

  return (
    <div ref={containerRef} className="relative md:hidden">
      <button
        ref={triggerRef}
        type="button"
        className="grid size-11 place-items-center rounded-control text-text transition-colors duration-(--dur-fast) ease-out hover:bg-surface-2"
        aria-expanded={isOpen}
        aria-controls={panelId}
        aria-label={t('nav.open')}
        onClick={toggle}
      >
        <MenuIcon />
      </button>
      {isOpen && (
        <nav
          id={panelId}
          aria-label={t('nav.label')}
          className="fixed inset-x-4 z-10 mt-1 flex max-h-[calc(100dvh-6rem)] overflow-y-auto rounded-panel border border-card-line bg-raised p-1 text-text shadow-elev-2"
        >
          <NavList onNavigate={close} />
        </nav>
      )}
    </div>
  );
}
