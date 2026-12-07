import { Link } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronIcon, IconButton, MenuIcon } from '../components/ui';
import { cx } from '../components/ui/class-names';
import { useNavRegistry, type NavEntry } from './nav-registry';
import { useCan } from './permissions';

const linkClass =
  'flex min-h-11 items-center gap-3 rounded-control px-3 py-2 font-medium text-text-muted transition-colors duration-(--dur-fast) ease-out hover:bg-surface-2 hover:text-text aria-[current=page]:bg-accent-soft aria-[current=page]:text-accent-text';

/** Entries the user may see: those with no required permission, or whose permission `can` grants. */
function useVisibleEntries(): readonly NavEntry[] {
  const registry = useNavRegistry();
  const can = useCan();
  return registry
    .entries()
    .filter((entry) => entry.requiredPermission === undefined || can(entry.requiredPermission));
}

/**
 * Side navigation, built only from registered entries (see {@link NavEntry}). On wide screens
 * it collapses to an icon rail; on narrow screens it is a row above the content.
 */
export function SideNav() {
  const { t } = useTranslation('shell');
  const entries = useVisibleEntries();
  const [isCollapsed, setIsCollapsed] = useState(false);
  const listId = useId();

  return (
    <nav
      aria-label={t('nav.label')}
      className={cx(
        'border-b border-divider bg-canvas p-3 md:border-b-0 md:border-e',
        isCollapsed ? 'md:w-16' : 'md:w-60',
        'md:shrink-0',
      )}
    >
      <div className="mb-2 hidden md:flex md:justify-end">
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
      <ul
        id={listId}
        className="flex gap-1 overflow-x-auto max-md:-m-1 max-md:p-1 md:flex-col md:overflow-visible"
      >
        {entries.map((entry) => {
          const label = t(entry.labelKey);
          const Icon = entry.icon;
          return (
            <li key={entry.id} className="shrink-0">
              <Link
                to={entry.to}
                className={linkClass}
                onFocus={(event) => {
                  // A keyboard user tabbing along the scrolling row must never land on a hidden entry.
                  event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                }}
                activeOptions={{ exact: entry.isExact ?? false }}
                title={isCollapsed ? label : undefined}
              >
                <Icon />
                <span className={cx(isCollapsed && 'md:sr-only')}>{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
