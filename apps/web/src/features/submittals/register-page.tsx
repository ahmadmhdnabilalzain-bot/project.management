import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { SearchField } from '../document-control/search-field';
import { DraftDialog } from './draft-dialog';
import { SUBMITTAL_PERMISSIONS } from './permissions';
import { RECORD_PATH, WaitingQueue } from './register-queue';
import { RegisterTable } from './register-table';
import { readView, type RegisterView } from './register-view';
import { useSubmittalRegister } from './submittal-queries';
import { oldestFirst } from './timing';

/** The submittal register. It opens on what waits for the caller's company. */
export function RegisterPage() {
  const { t } = useTranslation('document-control');
  useDocumentTitle(t('submittals.title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const view = readView(useSearch({ strict: false }));
  const navigate = useNavigate();
  const can = useCan();
  const [isCreating, setCreating] = useState(false);
  const register = useSubmittalRegister(user, projectId, view);
  const rows = register.data?.pages.flatMap((page) => page.data) ?? [];
  const isQueue = view.view === undefined;
  // The server lists newest first, so the oldest wait is known only once every page is read.
  const { hasNextPage, isFetchingNextPage, fetchNextPage, isFetchNextPageError } = register;
  const hasMoreToRead = isQueue && hasNextPage && !isFetchNextPageError;
  useEffect(() => {
    if (hasMoreToRead && !isFetchingNextPage) void fetchNextPage();
  }, [hasMoreToRead, isFetchingNextPage, fetchNextPage]);
  const now = new Date();

  const apply = (next: RegisterView) => {
    void navigate({ to: '.', search: readView(next), replace: true });
  };

  const empty = view.q ? (
    <EmptyState headingLevel={2} title={t('register.noMatchTitle')} />
  ) : view.view === 'late' ? (
    <EmptyState headingLevel={2} title={t('submittals.review.noneLate')} />
  ) : view.view === 'all' ? (
    <EmptyState
      headingLevel={2}
      title={t('submittals.emptyTitle')}
      description={t('submittals.emptyBody')}
    />
  ) : (
    <EmptyState
      headingLevel={2}
      title={t('submittals.nothingWaitingTitle')}
      action={
        <Button
          variant="secondary"
          onClick={() => {
            apply({ view: 'all' });
          }}
        >
          {t('submittals.showAll')}
        </Button>
      }
    />
  );

  return (
    <>
      <PageHeader
        title={t('submittals.title')}
        actions={
          can(SUBMITTAL_PERMISSIONS.create) && (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              {t('submittals.new')}
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <ViewTabs view={view} />
        <SearchField
          label={t('submittals.searchLabel')}
          applied={view.q ?? ''}
          onApply={(q) => {
            apply({ ...view, q });
          }}
        />
      </div>
      {register.error && (
        <ErrorState
          title={t('submittals.errorTitle')}
          error={register.error}
          onRetry={() => void register.refetch()}
          className="mb-4"
        />
      )}
      {isQueue && (register.isPending || hasMoreToRead) && <Skeleton />}
      {isQueue &&
        !register.isPending &&
        !hasMoreToRead &&
        !register.error &&
        rows.length === 0 &&
        empty}
      {isQueue && !hasMoreToRead && rows.length > 0 && (
        <WaitingQueue
          projectId={projectId}
          rows={oldestFirst(rows, now, user.organisationId)}
          organisationId={user.organisationId}
          now={now}
        />
      )}
      {!isQueue && (!register.error || rows.length > 0) && (
        <RegisterTable
          projectId={projectId}
          rows={rows}
          isLoading={register.isPending}
          empty={empty}
          footer={
            rows.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <p role="status" className="text-text-muted">
                  {t(register.hasNextPage ? 'submittals.showing' : 'submittals.count', {
                    count: rows.length,
                  })}
                </p>
                {register.hasNextPage && (
                  <Button
                    variant="secondary"
                    size="sm"
                    isLoading={register.isFetchingNextPage}
                    onClick={() => void register.fetchNextPage()}
                  >
                    {t('submittals.loadMore')}
                  </Button>
                )}
              </div>
            )
          }
        />
      )}
      <DraftDialog
        projectId={projectId}
        isOpen={isCreating}
        onClose={() => {
          setCreating(false);
        }}
        onSaved={(saved) => {
          void navigate({ to: RECORD_PATH, params: { projectId, submittalId: saved.id } });
        }}
      />
    </>
  );
}

/** Two views of one register, as links, so that each has an address. */
function ViewTabs({ view }: { readonly view: RegisterView }) {
  const { t } = useTranslation('document-control');
  const tab = (label: string, search: RegisterView, isCurrent: boolean) => (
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
  const q = view.q === undefined ? {} : { q: view.q };
  return (
    <nav aria-label={t('submittals.views')} className="flex gap-1">
      {tab(t('submittals.waiting'), q, view.view === undefined)}
      {tab(t('submittals.all'), { ...q, view: 'all' }, view.view === 'all')}
      {tab(t('submittals.review.late'), { ...q, view: 'late' }, view.view === 'late')}
    </nav>
  );
}
