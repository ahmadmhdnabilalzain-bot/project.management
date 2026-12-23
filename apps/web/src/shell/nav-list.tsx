import { Link, useRouterState } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronIcon } from '../components/ui';
import { cx } from '../components/ui/class-names';
import { browserPreferenceStorage } from '../i18n/browser-storage';
import { useLanguage } from '../i18n/use-language';
import { logger } from '../observability/logger';
import { NAV_ORDER } from './nav-registry';
import { useVisibleEntries, type VisibleEntry } from './visible-entries';

const OPEN_GROUPS_KEY = 'pm.menu-groups';

/** The current item is ink with a short line before it: no box. */
const linkClass =
  'relative flex items-center gap-3 rounded-control px-3 py-1.5 text-text-muted transition-colors duration-(--dur-fast) ease-out hover:text-ink aria-[current=page]:font-medium aria-[current=page]:text-ink aria-[current=page]:before:absolute aria-[current=page]:before:start-0 aria-[current=page]:before:inset-y-2.5 aria-[current=page]:before:w-0.5 aria-[current=page]:before:bg-ink';

/** The size and the thin line of every menu icon are set here and nowhere else. */
const ICON_CLASS = 'size-5 shrink-0 stroke-[1.4]';

export interface NavListProps {
  readonly id?: string;
  /** The icon rail: labels stay for screen readers only. */
  readonly isCollapsed?: boolean;
  readonly onNavigate?: () => void;
}

/** Which groups are open, kept across visits; a browser that blocks storage just forgets. */
function useOpenGroups() {
  const [storage] = useState(() => browserPreferenceStorage());
  const [open, setOpen] = useState<Readonly<Record<string, unknown>>>(() => {
    try {
      const stored: unknown = JSON.parse(storage.getItem(OPEN_GROUPS_KEY) ?? '{}');
      return typeof stored === 'object' && stored !== null ? { ...stored } : {};
    } catch (error) {
      logger.warn('The remembered menu groups could not be read.', {
        operation: 'useOpenGroups',
        errorName: error instanceof Error ? error.name : 'unknown',
      });
      return {};
    }
  });
  const set = (id: string, isOpen: boolean) => {
    const next = { ...open, [id]: isOpen };
    setOpen(next);
    try {
      storage.setItem(OPEN_GROUPS_KEY, JSON.stringify(next));
    } catch (error) {
      // Full storage: the choice lasts until the page is left.
      logger.warn('The menu groups could not be remembered.', {
        operation: 'useOpenGroups',
        errorName: error instanceof Error ? error.name : 'unknown',
      });
    }
  };
  return [open, set] as const;
}

/**
 * The menu's links: what stands alone first, then the groups, and the system pages at the foot.
 * The group of the page one is on is open until the person closes it, and stays marked then.
 */
export function NavList({ id, isCollapsed = false, onNavigate }: NavListProps) {
  const { t } = useTranslation('shell');
  const language = useLanguage();
  const entries = useVisibleEntries();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [open, setOpen] = useOpenGroups();
  const listId = useId();
  // One module's address can sit inside another's. On the inner module's pages the outer one is
  // not the current page, so it matches its own address only.
  const isWithin = (address: string) => pathname === address || pathname.startsWith(`${address}/`);
  const holdsTheCurrentEntry = (outer: string) =>
    entries.some(({ to }) => to.startsWith(`${outer}/`) && isWithin(to));

  const item = ({ entry, to }: VisibleEntry, isNested: boolean) => {
    const label = entry.label ? entry.label[language] : t(entry.labelKey);
    const Icon = entry.icon;
    return (
      <Link
        to={to}
        className={cx(linkClass, isNested ? 'min-h-10' : 'min-h-11')}
        activeOptions={{ exact: (entry.isExact ?? false) || holdsTheCurrentEntry(to) }}
        title={isCollapsed ? label : undefined}
        onClick={onNavigate}
      >
        <Icon className={ICON_CLASS} />
        <span className={cx(isCollapsed && 'sr-only')}>{label}</span>
      </Link>
    );
  };

  const alone = entries.filter(({ entry }) => !entry.group && entry.order < NAV_ORDER.system);
  const system = entries.filter(({ entry }) => !entry.group && entry.order >= NAV_ORDER.system);
  const groups = [
    ...new Map(
      entries.flatMap(({ entry }) => (entry.group ? [[entry.group.id, entry.group]] : [])),
    ).values(),
  ].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

  return (
    <ul id={id} className="flex flex-1 flex-col gap-1">
      {alone.map((one) => (
        <li key={one.entry.id}>{item(one, false)}</li>
      ))}
      {groups.map((group) => {
        const members = entries.filter(({ entry }) => entry.group?.id === group.id);
        const isCurrent = members.some(
          ({ to }) => pathname === to || pathname.startsWith(`${to}/`),
        );
        const isOpen =
          isCollapsed ||
          (typeof open[group.id] === 'boolean' ? open[group.id] === true : isCurrent);
        const name = group.label[language];
        const membersId = `${listId}-${group.id}`;
        return (
          <li key={group.id} className="border-t border-divider pt-1">
            {!isCollapsed && (
              <button
                type="button"
                className="relative flex min-h-10 w-full items-center gap-3 rounded-control px-3 text-start text-text-muted transition-colors duration-(--dur-fast) hover:text-ink data-current:font-medium data-current:text-ink data-current:before:absolute data-current:before:start-0 data-current:before:inset-y-2.5 data-current:before:w-0.5 data-current:before:bg-ink"
                aria-expanded={isOpen}
                aria-controls={membersId}
                data-current={isCurrent || undefined}
                onClick={() => {
                  setOpen(group.id, !isOpen);
                }}
              >
                {group.icon && <group.icon className={ICON_CLASS} />}
                <span className="min-w-0 flex-1">{name}</span>
                <ChevronIcon
                  className={cx(
                    'size-4 shrink-0 transition-transform duration-(--dur-fast)',
                    isOpen ? 'rotate-90' : 'rtl:-scale-x-100',
                  )}
                />
              </button>
            )}
            <ul id={membersId} aria-label={name} hidden={!isOpen} className="flex flex-col gap-0.5">
              {members.map((one) => (
                <li key={one.entry.id}>{item(one, true)}</li>
              ))}
            </ul>
          </li>
        );
      })}
      {system.map((one, index) => (
        <li
          key={one.entry.id}
          className={cx(index === 0 && 'mt-auto border-t border-divider pt-1')}
        >
          {item(one, false)}
        </li>
      ))}
    </ul>
  );
}
