import { SUBMITTAL_STATES, type StageView } from '@pm/contracts';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useProjectStage } from '../../api/use-project-stage';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { cx } from '../../components/ui/class-names';
import { STICKY_TOOLS } from '../../components/ui/sticky-tools';
import { useSignedInUser } from '../auth/session-context';
import { SearchField } from '../document-control/search-field';
import { DraftDialog } from './draft-dialog';
import { LocationPicker } from './location-picker';
import { SUBMITTAL_PERMISSIONS } from './permissions';
import { RECORD_PATH, WaitingQueue } from './register-queue';
import { RegisterTable } from './register-table';
import { useNameList } from './submittal-text';
import { readView, type RegisterView } from './register-view';
import { useSubmittalRegister } from './submittal-queries';
import { mostOverdueFirst, oldestFirst } from './timing';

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
  const isLate = view.view === 'late';
  // The server lists newest first, so the oldest wait and the most overdue review are known only
  // once every page is read.
  const { hasNextPage, isFetchingNextPage, fetchNextPage, isFetchNextPageError } = register;
  const hasMoreToRead = (isQueue || isLate) && hasNextPage && !isFetchNextPageError;
  useEffect(() => {
    if (hasMoreToRead && !isFetchingNextPage) void fetchNextPage();
  }, [hasMoreToRead, isFetchingNextPage, fetchNextPage]);
  // A company that only reads has nothing waiting for it, ever: on arrival it gets the whole
  // register, not an empty queue (ledger L-083). The tab still opens the queue afterwards.
  const arrived = useRef(false);
  const isRead = register.isSuccess && !hasNextPage;
  const opensOnAll =
    view.view === undefined &&
    view.q === undefined &&
    rows.length === 0 &&
    !can(SUBMITTAL_PERMISSIONS.create);
  useEffect(() => {
    if (arrived.current || !isRead) return;
    arrived.current = true;
    if (opensOnAll) void navigate({ to: '.', search: { view: 'all' }, replace: true });
  }, [isRead, opensOnAll, navigate]);
  const mayCreate = can(SUBMITTAL_PERMISSIONS.create);
  const stage = useProjectStage(user, projectId, mayCreate && can('project_stage:view'));
  // Offered once the stage is known. A stage that cannot be read leaves the decision to the server.
  const closedAt = stage.data?.submissionsOpen === false ? stage.data.stage : undefined;
  const offersNew = mayCreate && !stage.isLoading && closedAt === undefined;
  const now = new Date();

  const apply = (next: RegisterView) => {
    void navigate({ to: '.', search: readView(next), replace: true });
  };

  const empty =
    view.q || view.location ? (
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
          offersNew && (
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
      <div className={cx('mb-4 flex flex-wrap items-center gap-3', STICKY_TOOLS)}>
        <ViewTabs view={view} />
        <SearchField
          label={t('submittals.searchLabel')}
          applied={view.q ?? ''}
          onApply={(q) => {
            apply({ ...view, q });
          }}
        />
        <div className="w-full sm:w-72">
          <LocationPicker
            projectId={projectId}
            label={t('submittals.field.locationNodeId')}
            isLabelHidden
            noneText={t('submittals.location.all')}
            value={view.location ?? ''}
            onChange={(location) => {
              apply({ ...view, location: location === '' ? undefined : location });
            }}
          />
        </div>
      </div>
      {!isQueue && view.state !== undefined && <StateFilter view={view} state={view.state} />}
      {mayCreate && closedAt !== undefined && <ClosedNotice stage={closedAt} />}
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
          rows={isLate ? mostOverdueFirst(rows) : rows}
          isLoading={register.isPending || (isLate && hasMoreToRead)}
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

/** What stays when the reader moves between the views of the register. */
const narrowedBy = ({ q, location }: RegisterView): RegisterView => ({
  ...(q === undefined ? {} : { q }),
  ...(location === undefined ? {} : { location }),
});

/** Why nothing new can be raised yet, and who can change that. */
function ClosedNotice({ stage }: { readonly stage: StageView['stage'] }) {
  const { t } = useTranslation('document-control');
  const at =
    stage === 'appointment' || stage === 'design' || stage === 'tender'
      ? `${t(`submittals.closed.${stage}`)} `
      : '';
  return (
    <p className="mb-4 rounded-card border border-accent-line bg-accent-soft p-4">
      {at}
      {t('submittals.closed.body')}
    </p>
  );
}

/** Says which states the list is narrowed to, and gives the way back to all of them. */
function StateFilter({ view, state }: { readonly view: RegisterView; readonly state: string }) {
  const { t } = useTranslation('document-control');
  const list = useNameList();
  const names = state.split(',').flatMap((one) => {
    const known = SUBMITTAL_STATES.find((candidate) => candidate === one);
    return known ? [t(`submittals.state.${known}`)] : [];
  });
  return (
    <p className="mb-4 flex flex-wrap items-center gap-x-4 rounded-card border border-accent-line bg-accent-soft px-4">
      <span>{t('submittals.onlyState', { states: list(names) })}</span>
      <Link
        to="."
        search={{ view: 'all', ...narrowedBy(view) }}
        replace
        className="inline-flex min-h-11 items-center font-medium text-accent-text underline underline-offset-4"
      >
        {t('submittals.everyState')}
      </Link>
    </p>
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
  const q = narrowedBy(view);
  return (
    <nav aria-label={t('submittals.views')} className="flex gap-1">
      {tab(t('submittals.waiting'), q, view.view === undefined)}
      {tab(t('submittals.all'), { ...q, view: 'all' }, view.view === 'all')}
      {tab(t('submittals.review.late'), { ...q, view: 'late' }, view.view === 'late')}
    </nav>
  );
}
