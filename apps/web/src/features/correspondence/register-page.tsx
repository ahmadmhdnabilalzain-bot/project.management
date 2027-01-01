import type { CorrespondenceResponse } from '@pm/contracts';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  type DataTableColumn,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { DraftDialog } from './draft-dialog';
import { CORRESPONDENCE_PERMISSIONS } from './permissions';
import { useCorrespondenceLog } from './queries';
import { RegisterFilters } from './register-filters';
import { isNarrowed, readView, type RegisterView } from './register-view';
import { dayMoment, dueOf, StateBadge } from './text';

export const RECORD_PATH = '/projects/$projectId/document-control/correspondence/$correspondenceId';

/** The log of instructions, letters and memos. It opens on what waits for the caller's company. */
export function RegisterPage() {
  const { t } = useTranslation('document-control');
  useDocumentTitle(t('correspondence.title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const view = readView(useSearch({ strict: false }));
  const navigate = useNavigate();
  const can = useCan();
  const [isCreating, setCreating] = useState(false);
  const log = useCorrespondenceLog(user, projectId, view);
  const rows = log.data?.pages.flatMap((page) => page.data) ?? [];
  const columns = useColumns(projectId);

  // A company that only reads has nothing waiting for it, ever: on arrival it gets everything.
  const arrived = useRef(false);
  const isRead = log.isSuccess;
  const opensOnAll =
    view.view === undefined && rows.length === 0 && !can(CORRESPONDENCE_PERMISSIONS.create);
  useEffect(() => {
    if (arrived.current || !isRead) return;
    arrived.current = true;
    if (opensOnAll) void navigate({ to: '.', search: { view: 'all' }, replace: true });
  }, [isRead, opensOnAll, navigate]);

  return (
    <>
      <PageHeader
        title={t('correspondence.title')}
        actions={
          can(CORRESPONDENCE_PERMISSIONS.create) && (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              {t('correspondence.new')}
            </Button>
          )
        }
      />
      <ViewTabs view={view} />
      {view.view === 'all' && <RegisterFilters view={view} />}
      {log.error && (
        <ErrorState
          title={t('correspondence.errorTitle')}
          error={log.error}
          onRetry={() => void log.refetch()}
          className="mb-4"
        />
      )}
      {(!log.error || rows.length > 0) && (
        <DataTable
          caption={t('correspondence.title')}
          isCaptionHidden
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          isLoading={log.isPending}
          emptyState={<Empty view={view} />}
          footer={
            rows.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <p role="status" className="text-text-muted">
                  {t(log.hasNextPage ? 'correspondence.showing' : 'correspondence.count', {
                    count: rows.length,
                  })}
                </p>
                {log.hasNextPage && (
                  <Button
                    variant="secondary"
                    size="sm"
                    isLoading={log.isFetchingNextPage}
                    onClick={() => void log.fetchNextPage()}
                  >
                    {t('correspondence.loadMore')}
                  </Button>
                )}
              </div>
            )
          }
        />
      )}
      {isCreating && (
        <DraftDialog
          projectId={projectId}
          onClose={() => {
            setCreating(false);
          }}
          onSaved={(saved) => {
            void navigate({
              to: RECORD_PATH,
              params: { projectId, correspondenceId: saved.id },
            });
          }}
        />
      )}
    </>
  );
}

function useColumns(projectId: string): readonly DataTableColumn<CorrespondenceResponse>[] {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  return [
    {
      key: 'ref',
      header: t('correspondence.column.ref'),
      cell: (row) => (
        <Link
          to={RECORD_PATH}
          params={{ projectId, correspondenceId: row.id }}
          className="inline-flex min-h-11 items-center font-medium whitespace-nowrap text-accent-text underline-offset-4 hover:underline"
        >
          {row.reference === null ? t('correspondence.noRef') : <bdi>{row.reference}</bdi>}
        </Link>
      ),
    },
    {
      key: 'subject',
      header: t('correspondence.column.subject'),
      cell: (row) => (
        <>
          <bdi className="block">{row.subject}</bdi>
          <span className="block text-sm text-text-muted">
            {t(`correspondence.kind.${row.kind}`)}
          </span>
        </>
      ),
    },
    {
      key: 'state',
      header: t('correspondence.column.state'),
      cell: (row) => <StateBadge state={row.state} />,
    },
    {
      key: 'from',
      header: t('correspondence.column.from'),
      cell: (row) => <bdi>{row.fromOrganisationName}</bdi>,
    },
    {
      key: 'to',
      header: t('correspondence.column.to'),
      cell: (row) => <bdi>{row.toOrganisationName}</bdi>,
    },
    {
      key: 'due',
      header: t('correspondence.column.due'),
      cell: (row) => {
        const due = dueOf(row);
        if (due === null) return '–';
        return (
          <span className="flex flex-wrap items-center gap-x-2">
            {t(`correspondence.due.${due.what}`, { date: format.date(dayMoment(due.day)) })}
            {due.isLate && <Badge tone="danger">{t('correspondence.lateMark')}</Badge>}
          </span>
        );
      },
    },
  ];
}

function Empty({ view }: { readonly view: RegisterView }) {
  const { t } = useTranslation('document-control');
  const navigate = useNavigate();
  if (view.view === 'late') {
    return <EmptyState headingLevel={2} title={t('correspondence.noneLate')} />;
  }
  if (isNarrowed(view)) {
    return <EmptyState headingLevel={2} title={t('correspondence.noneMatch')} />;
  }
  if (view.view === 'all') {
    return (
      <EmptyState
        headingLevel={2}
        title={t('correspondence.emptyTitle')}
        description={t('correspondence.emptyBody')}
      />
    );
  }
  return (
    <EmptyState
      headingLevel={2}
      title={t('correspondence.nothingWaitingTitle')}
      action={
        <Button
          variant="secondary"
          onClick={() => {
            void navigate({ to: '.', search: { view: 'all' }, replace: true });
          }}
        >
          {t('correspondence.showAll')}
        </Button>
      }
    />
  );
}

/** Three views of one log, as links, so that each has an address. */
function ViewTabs({ view }: { readonly view: RegisterView }) {
  const { t } = useTranslation('document-control');
  const tab = (label: string, search: RegisterView) => (
    <Link
      to="."
      search={search}
      replace
      aria-current={view.view === search.view ? 'page' : undefined}
      className={`inline-flex min-h-11 items-center border-b-2 px-3 font-medium ${
        view.view === search.view
          ? 'border-accent text-text'
          : 'border-transparent text-text-muted hover:text-text'
      }`}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label={t('correspondence.views')} className="mb-4 flex gap-1">
      {tab(t('correspondence.waiting'), {})}
      {tab(t('correspondence.all'), { view: 'all' })}
      {tab(t('correspondence.late'), { view: 'late' })}
    </nav>
  );
}
