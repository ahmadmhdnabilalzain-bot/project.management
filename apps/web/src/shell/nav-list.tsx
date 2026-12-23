import { Link, useRouterState } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { cx } from '../components/ui/class-names';
import { NAV_ORDER } from './nav-registry';
import { useVisibleEntries } from './visible-entries';

const linkClass =
  'flex min-h-11 items-center gap-3 rounded-control px-3 py-2 font-medium text-text-muted transition-colors duration-(--dur-fast) ease-out hover:bg-surface-2 hover:text-text aria-[current=page]:bg-accent-soft aria-[current=page]:text-accent-text';

/** The size of every menu icon is set here and nowhere else; the icons bring one stroke width. */
const ICON_CLASS = 'size-5 shrink-0';

export interface NavListProps {
  readonly id?: string;
  /** The icon rail: labels stay for screen readers only. */
  readonly isCollapsed?: boolean;
  readonly onNavigate?: () => void;
}

/** The menu's links. System pages sit at the foot, apart from the work. */
export function NavList({ id, isCollapsed = false, onNavigate }: NavListProps) {
  const { t } = useTranslation('shell');
  const entries = useVisibleEntries();
  const firstSystem = entries.findIndex(({ entry }) => entry.order >= NAV_ORDER.system);
  const path = useRouterState({ select: (state) => state.location.pathname });
  // One module's address can sit inside another's. On the inner module's pages the outer one is
  // not the current page, so it matches its own address only.
  const isWithin = (address: string) => path === address || path.startsWith(`${address}/`);
  const holdsTheCurrentEntry = (outer: string) =>
    entries.some(({ to }) => to.startsWith(`${outer}/`) && isWithin(to));

  return (
    <ul id={id} className="flex flex-1 flex-col gap-1">
      {entries.map(({ entry, to }, index) => {
        const label = t(entry.labelKey);
        const Icon = entry.icon;
        return (
          <li
            key={entry.id}
            className={cx(index === firstSystem && 'mt-auto border-t border-divider pt-1')}
          >
            <Link
              to={to}
              className={linkClass}
              activeOptions={{ exact: (entry.isExact ?? false) || holdsTheCurrentEntry(to) }}
              title={isCollapsed ? label : undefined}
              onClick={onNavigate}
            >
              <Icon className={ICON_CLASS} />
              <span className={cx(isCollapsed && 'sr-only')}>{label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
