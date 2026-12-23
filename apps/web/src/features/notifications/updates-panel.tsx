import { useRouterState } from '@tanstack/react-router';
import { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Card, EmptyState, ErrorState, Skeleton } from '../../components/ui';
import { useLanguage } from '../../i18n/use-language';
import { useNow } from '../../i18n/use-now';
import { useSignedInUser } from '../auth/session-context';
import { UPDATES_ANCHOR } from './anchor';
import { useOpensScreen } from './opens-screen';
import { isForbidden, useMarkAllRead, useMarkRead, useUnreadCount, useUpdates } from './queries';
import { UpdateRow } from './update-row';

/** The person's updates, newest first. Reading one does not finish any work. */
export function UpdatesPanel() {
  const { t } = useTranslation('dashboard');
  const language = useLanguage();
  const user = useSignedInUser();
  const updates = useUpdates(user, language);
  const unread = useUnreadCount(user);
  const markRead = useMarkRead(user);
  const markAllRead = useMarkAllRead(user);
  const opensScreen = useOpensScreen();
  const headingId = useId();
  const headingRef = useArrivalFocus();
  const now = useNow();
  const items = updates.data?.pages.flatMap((page) => page.data) ?? [];
  const newest = items[0]?.seq;

  // A page holds only what the reader may still open, so it can be empty while older ones exist.
  const { hasNextPage, isFetchingNextPage, fetchNextPage, isFetchNextPageError, fetchOlder } =
    updates;
  const readsOn = items.length === 0 && hasNextPage && !isFetchNextPageError;
  // The number of pages is a dependency: a page can arrive before the screen ever shows that it
  // was being fetched, and the next one must still be asked for.
  const pageCount = updates.data?.pages.length ?? 0;
  useEffect(() => {
    if (readsOn && !isFetchingNextPage) void fetchNextPage();
  }, [pageCount, readsOn, isFetchingNextPage, fetchNextPage]);

  const failure = markAllRead.error ?? markRead.error;
  const isConflict = failure instanceof ApiError && failure.status === 409;

  return (
    <section id={UPDATES_ANCHOR} aria-labelledby={headingId} className="max-w-3xl">
      <Card>
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
          <h2 id={headingId} ref={headingRef} tabIndex={-1} className="rounded-control text-lg">
            {t('updates.title')}
          </h2>
          {(unread.data?.count ?? 0) > 0 && newest !== undefined && (
            <Button
              variant="quiet"
              size="sm"
              isLoading={markAllRead.isPending}
              onClick={() => {
                headingRef.current?.focus();
                markAllRead.mutate(newest);
              }}
            >
              {t('updates.markAllRead')}
            </Button>
          )}
        </div>
        {failure && (
          <ErrorState
            title={t('updates.notMarkedTitle')}
            {...(isConflict ? { description: t('updates.otherCompany') } : { error: failure })}
            headingLevel={3}
            className="mt-2"
          />
        )}
        {isForbidden(updates.error) ? (
          <EmptyState
            headingLevel={3}
            title={t('updates.forbiddenTitle')}
            description={t('updates.forbiddenBody')}
          />
        ) : (
          <>
            {updates.error && (
              <ErrorState
                title={t('updates.errorTitle')}
                error={updates.error}
                onRetry={() => void updates.retry()}
                headingLevel={3}
                className="mt-2"
              />
            )}
            {(updates.isPending || readsOn) && <UpdatesSkeleton />}
            {items.length > 0 && (
              <ul aria-labelledby={headingId}>
                {items.map((update) => (
                  <UpdateRow
                    key={update.id}
                    update={update}
                    canOpen={opensScreen(update.record.deepLink)}
                    now={now}
                    onRead={(id) => {
                      markRead.mutate(id);
                    }}
                  />
                ))}
              </ul>
            )}
            {!updates.isPending && !updates.error && !hasNextPage && items.length === 0 && (
              <EmptyState
                headingLevel={3}
                title={t('updates.emptyTitle')}
                description={t('updates.emptyBody')}
              />
            )}
            {hasNextPage && items.length > 0 && (
              <div className="pt-3">
                <Button
                  variant="secondary"
                  size="sm"
                  isLoading={isFetchingNextPage}
                  onClick={() => void fetchOlder()}
                >
                  {t('updates.older')}
                </Button>
              </div>
            )}
          </>
        )}
      </Card>
    </section>
  );
}

/** Coming from the bell, the reader lands on the heading, however often they press it. */
function useArrivalFocus() {
  const ref = useRef<HTMLHeadingElement>(null);
  const hash = useRouterState({ select: (state) => state.location.hash });
  const visit = useRouterState({ select: (state) => state.location.state.__TSR_key });
  useEffect(() => {
    if (hash === UPDATES_ANCHOR) ref.current?.focus();
  }, [hash, visit]);
  return ref;
}

function UpdatesSkeleton() {
  const { t } = useTranslation('dashboard');
  return (
    <div className="flex flex-col gap-4 py-3">
      <p role="status" className="sr-only">
        {t('updates.loading')}
      </p>
      {[0, 1, 2].map((row) => (
        <div key={row} className="flex flex-col gap-2">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-3 w-3/4" />
        </div>
      ))}
    </div>
  );
}
