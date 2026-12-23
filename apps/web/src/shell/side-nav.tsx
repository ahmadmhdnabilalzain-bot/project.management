import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronIcon, IconButton, MenuIcon } from '../components/ui';
import { cx } from '../components/ui/class-names';
import { NavList } from './nav-list';

/**
 * Side navigation, built only from registered entries (see {@link NavEntry}). It collapses to an
 * icon rail. Narrow screens use the menu button in the top bar instead ({@link MobileNav}).
 */
export function SideNav() {
  const { t } = useTranslation('shell');
  const [isCollapsed, setIsCollapsed] = useState(false);
  const listId = useId();

  return (
    <nav
      aria-label={t('nav.label')}
      className={cx(
        'border-e border-divider bg-surface max-md:hidden md:shrink-0 print:hidden',
        isCollapsed ? 'md:w-16' : 'md:w-56',
      )}
    >
      {/* Stays in reach on a long page; its top clears the demo notice, which is pinned too. */}
      <div className="sticky top-10 flex h-[calc(100dvh-6.5rem)] flex-col gap-2 overflow-y-auto p-3">
        <div
          className={cx(
            'flex items-center border-b border-divider pb-2',
            isCollapsed ? 'justify-center' : 'justify-between ps-3',
          )}
        >
          {!isCollapsed && (
            <span aria-hidden="true" className="text-sm font-medium text-text-muted">
              {t('nav.open')}
            </span>
          )}
          <IconButton
            label={t('nav.toggle')}
            icon={
              isCollapsed ? (
                <ChevronIcon className="size-5 shrink-0 rtl:-scale-x-100" />
              ) : (
                <MenuIcon />
              )
            }
            aria-expanded={!isCollapsed}
            aria-controls={listId}
            onClick={() => {
              setIsCollapsed((collapsed) => !collapsed);
            }}
          />
        </div>
        <NavList id={listId} isCollapsed={isCollapsed} />
      </div>
    </nav>
  );
}
