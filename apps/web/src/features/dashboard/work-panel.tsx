import type { WorkItemResponse } from '@pm/contracts';
import { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useReadOn } from '../../api/use-read-on';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Skeleton,
  useFocusAfterMore,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useLanguage } from '../../i18n/use-language';
import { useNow } from '../../i18n/use-now';
import { useSignedInUser } from '../auth/session-context';
import { useOpensScreen } from '../notifications/opens-screen';
import { isForbidden } from '../notifications/queries';
import { groupOf, WORK_GROUPS, type WorkGroup } from './work-groups';
import { useWorkCounts, useWorkItems } from './work-queries';
import { WorkRow } from './work-row';

/** What waits for the person, in the order to work it: overdue, today, coming up, no date. */
export function WorkPanel() {
  const { t } = useTranslation('dashboard');
  const language = useLanguage();
  const user = useSignedInUser();
  const work = useWorkItems(user, language);
  const headingId = useId();
  const items = work.data?.pages.flatMap((page) => page.data) ?? [];
  const readsOn = useReadOn(work, items.length === 0);
  const sectionRef = useRef<HTMLElement>(null);
  const askedForMore = useFocusAfterMore(
    sectionRef,
    items.map((item) => item.id),
    work.hasNextPage,
  );

  return (
    <section
      ref={sectionRef}
      aria-labelledby={headingId}
      className="@container flex flex-col gap-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={headingId} className="text-lg">
          {t('work.title')}
        </h2>
        <WorkTotals />
      </div>
      {isForbidden(work.error) ? (
        <Card>
          <EmptyState
            headingLevel={3}
            title={t('work.forbiddenTitle')}
            description={t('work.forbiddenBody')}
          />
        </Card>
      ) : (
        <>
          {work.error && (
            <ErrorState
              title={t('work.errorTitle')}
              error={work.error}
              onRetry={() => void work.retry()}
              headingLevel={3}
            />
          )}
          {(work.isPending || readsOn) && <WorkSkeleton />}
          {items.length > 0 && <WorkGroups items={items} />}
          {!work.isPending && !work.error && !work.hasNextPage && items.length === 0 && (
            <Card>
              <EmptyState
                headingLevel={3}
                title={t('work.emptyTitle')}
                description={t('work.emptyBody')}
              />
            </Card>
          )}
          {work.hasNextPage && items.length > 0 && (
            <div>
              <Button
                variant="secondary"
                size="sm"
                isLoading={work.isFetchingNextPage}
                onClick={() => {
                  askedForMore();
                  void work.fetchMore();
                }}
              >
                {t('work.more')}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** How many wait, as the server counts them: the list may not have read them all yet. */
function WorkTotals() {
  const { t } = useTranslation('dashboard');
  const format = useFormatters();
  const { data } = useWorkCounts(useSignedInUser());
  if (!data || data.open.count === 0) return null;
  const shown = ({ count, capped }: { readonly count: number; readonly capped: boolean }) =>
    capped ? `${format.number(count)}+` : format.number(count);
  return (
    <p className="text-sm text-text-muted">
      {t('work.totals', { open: shown(data.open), overdue: shown(data.overdue) })}
    </p>
  );
}

function WorkGroups({ items }: { readonly items: readonly WorkItemResponse[] }) {
  const opensScreen = useOpensScreen();
  // The day on site turns while the page is open.
  const now = useNow();
  const grouped = Map.groupBy(items, (item) => groupOf(item, now));
  return WORK_GROUPS.map((group) => {
    const rows = grouped.get(group);
    return rows === undefined ? null : (
      <Group key={group} group={group}>
        {rows.map((item) => (
          <WorkRow
            key={item.id}
            item={item}
            group={group}
            canOpen={opensScreen(item.record.deepLink)}
          />
        ))}
      </Group>
    );
  });
}

function Group({
  group,
  children,
}: {
  readonly group: WorkGroup;
  readonly children: React.ReactNode;
}) {
  const { t } = useTranslation('dashboard');
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="overflow-hidden rounded-card border border-card-line bg-surface shadow-elev-1"
    >
      <h3
        id={id}
        className={`border-b border-divider px-4 py-3 text-base font-medium ${
          group === 'overdue' ? 'text-critical' : 'text-ink'
        }`}
      >
        {t(`work.group.${group}`)}
      </h3>
      <ul>{children}</ul>
    </section>
  );
}

function WorkSkeleton() {
  const { t } = useTranslation('dashboard');
  return (
    <Card>
      <p role="status" className="sr-only">
        {t('work.loading')}
      </p>
      <div className="flex flex-col gap-4">
        {[0, 1, 2].map((row) => (
          <div key={row} className="flex flex-col gap-2">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        ))}
      </div>
    </Card>
  );
}
