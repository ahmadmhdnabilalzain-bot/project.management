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
        'flex flex-col border-e border-divider bg-canvas p-3 max-md:hidden md:shrink-0',
        isCollapsed ? 'md:w-16' : 'md:w-60',
      )}
    >
      <div className="mb-2 flex justify-end">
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
    </nav>
  );
}
