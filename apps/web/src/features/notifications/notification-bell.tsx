import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BellIcon } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { UPDATES_ANCHOR } from './anchor';
import { updateListKey, useUnreadCount, workKey } from './queries';

/**
 * The way to the updates from any screen, with how many are unread. A new one is said politely to
 * a screen reader and read into the list; the focus stays where the person has it.
 */
export function NotificationBell() {
  const { t } = useTranslation('shell');
  const format = useFormatters();
  const user = useSignedInUser();
  const { data } = useUnreadCount(user);
  const arrived = useArrivals(data?.count);
  const count = data?.count ?? 0;
  const shown = data?.capped ? `${format.number(count)}+` : format.number(count);
  const name =
    count === 0
      ? t('updates.bell')
      : t(data?.capped ? 'updates.bellCapped' : 'updates.bellUnread', { count });

  return (
    <>
      <Link
        to="/my-work"
        hash={UPDATES_ANCHOR}
        aria-label={name}
        className="relative flex size-11 items-center justify-center rounded-control text-text transition-colors duration-(--dur-fast) ease-out hover:bg-surface-2 md:size-9"
      >
        <BellIcon />
        {count > 0 && (
          <span
            aria-hidden="true"
            className="absolute -end-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-xs font-medium text-on-accent ring-2 ring-canvas"
          >
            <bdi>{shown}</bdi>
          </span>
        )}
      </Link>
      <span aria-live="polite" aria-atomic="true" className="sr-only">
        {/* A new node each time: the same words a second time would otherwise not be spoken. */}
        {arrived.count > 0 && (
          <span key={arrived.time}>{t('updates.arrived', { count: arrived.count })}</span>
        )}
      </span>
    </>
  );
}

/**
 * How many unread entries came since the last answer, for the same person in the same company,
 * and which time this is.
 */
function useArrivals(count: number | undefined): { readonly count: number; readonly time: number } {
  const user = useSignedInUser();
  const queries = useQueryClient();
  const reader = `${user.identityId}:${user.organisationId ?? ''}`;
  const last = useRef<{ readonly reader: string; readonly count: number }>(undefined);
  const [arrived, setArrived] = useState({ count: 0, time: 0 });

  useEffect(() => {
    if (count === undefined) return;
    const before = last.current?.reader === reader ? last.current.count : undefined;
    last.current = { reader, count };
    if (before === count) return;
    const more = before === undefined ? 0 : count - before;
    setArrived(({ time }) => ({ count: Math.max(0, more), time: time + 1 }));
    if (more <= 0) return;
    void queries.invalidateQueries({ queryKey: updateListKey(user) });
    void queries.invalidateQueries({ queryKey: workKey(user) });
  }, [count, reader, queries, user]);

  return arrived;
}
