import type { MeetingListItem } from '@pm/contracts';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { LatestMinutes } from './latest-minutes';
import { useMeetingList, type MeetingListFilter } from './meeting-queries';
import { useLocalTitle } from './meeting-text';
import { MEETINGS_PATH, MEETING_PATH } from './paths';
import { Schedule } from './schedule';
import { SeriesDialog } from './series-dialog';
import { siteToday } from './site-time';
import { NotFoundPage } from '../../routes/not-found-page';

/** The schedule. It opens on what is coming. */
export function MeetingsPage() {
  const { t } = useTranslation('meetings');
  useDocumentTitle(t('title'));
  const search: { view?: string } = useSearch({ strict: false });
  const showsAll = search.view === 'all';
  const [today] = useState(siteToday);
  return (
    <MeetingList
      filter={showsAll ? {} : { from: today }}
      title={() => t('title')}
      tabs={
        <>
          <LatestMinutes />
          <ViewTabs showsAll={showsAll} />
        </>
      }
      emptyKey={showsAll ? 'All' : 'Upcoming'}
    />
  );
}

/** Every meeting of one series, which is also where its notices lead once none is ahead. */
export function SeriesPage() {
  const { t } = useTranslation('meetings');
  const { seriesId = '' }: { seriesId?: string } = useParams({ strict: false });
  const projectId = useProjectId() ?? '';
  const titleOf = useLocalTitle();
  const title = (first: MeetingListItem | undefined) => (first ? titleOf(first) : t('series'));
  return (
    <MeetingList
      filter={{ seriesId }}
      title={title}
      breadcrumbTo={MEETINGS_PATH.replace('$projectId', projectId)}
      emptyKey="All"
    />
  );
}

function MeetingList({
  filter,
  title,
  tabs,
  breadcrumbTo,
  emptyKey,
}: {
  readonly filter: MeetingListFilter;
  readonly title: (first: MeetingListItem | undefined) => string;
  readonly tabs?: React.ReactNode;
  readonly breadcrumbTo?: string;
  readonly emptyKey: 'All' | 'Upcoming';
}) {
  const { t } = useTranslation('meetings');
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const navigate = useNavigate();
  const [isCreating, setCreating] = useState(false);
  const list = useMeetingList(user, projectId, filter);
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const canCreate = list.data?.pages[0]?.canCreate === true;
  const heading = title(items[0]);

  if (list.error instanceof ApiError && list.error.status === 403) {
    return (
      <>
        <PageHeader title={t('title')} />
        <EmptyState headingLevel={2} title={t('noAccessTitle')} description={t('noAccessBody')} />
      </>
    );
  }
  // No seat on the project at all, or no such series.
  if (list.error instanceof ApiError && list.error.status === 404) return <NotFoundPage />;

  return (
    <>
      <PageHeader
        title={heading}
        {...(breadcrumbTo === undefined
          ? {}
          : { breadcrumbs: [{ label: t('seriesBack'), to: breadcrumbTo }, { label: heading }] })}
        actions={
          canCreate && (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              {t('newSeries')}
            </Button>
          )
        }
      />
      {tabs}
      {list.error && (
        <ErrorState
          title={t('errorTitle')}
          error={list.error}
          onRetry={() => void list.refetch()}
          className="mb-4"
        />
      )}
      {list.isPending && <Skeleton />}
      {list.data && items.length === 0 && (
        <EmptyState
          headingLevel={2}
          title={t(`empty${emptyKey}Title`)}
          description={t(`empty${emptyKey}Body`)}
          action={
            emptyKey === 'Upcoming' && (
              <Button
                variant="secondary"
                onClick={() => void navigate({ to: '.', search: { view: 'all' } })}
              >
                {t('showAll')}
              </Button>
            )
          }
        />
      )}
      {items.length > 0 && <Schedule projectId={projectId} items={items} />}
      {list.hasNextPage && (
        <Button
          variant="secondary"
          className="mt-4"
          isLoading={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {t('loadMore')}
        </Button>
      )}
      <SeriesDialog
        projectId={projectId}
        isOpen={isCreating}
        onClose={() => {
          setCreating(false);
        }}
        onCreated={(meetingId) => {
          void navigate({ to: MEETING_PATH, params: { projectId, meetingId } });
        }}
      />
    </>
  );
}

function ViewTabs({ showsAll }: { readonly showsAll: boolean }) {
  const { t } = useTranslation('meetings');
  const tab = (label: string, search: { view?: 'all' }, isCurrent: boolean) => (
    <Link
      to="."
      search={search}
      replace
      aria-current={isCurrent ? 'page' : undefined}
      className={`inline-flex min-h-11 items-center border-b-2 px-3 font-medium ${
        isCurrent ? 'border-accent text-text' : 'border-transparent text-text-muted hover:text-text'
      }`}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label={t('views')} className="mb-4 flex gap-1">
      {tab(t('upcoming'), {}, !showsAll)}
      {tab(t('all'), { view: 'all' }, showsAll)}
    </nav>
  );
}
