import { RFI_STATES, type RfiResponse } from '@pm/contracts';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  Select,
  type DataTableColumn,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { DraftDialog } from './draft-dialog';
import { RFI_PERMISSIONS } from './permissions';
import { useRfiRegister } from './queries';
import { readView, type RegisterView } from './register-view';
import { DueIn, holderOf, RfiStateBadge, dueMoment } from './rfi-text';

export const RECORD_PATH = '/projects/$projectId/document-control/rfis/$rfiId';

/** The register of requests for information. It opens on what waits for the caller's company. */
export function RegisterPage() {
  const { t } = useTranslation('document-control');
  useDocumentTitle(t('rfi.title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const view = readView(useSearch({ strict: false }));
  const navigate = useNavigate();
  const can = useCan();
  const format = useFormatters();
  const [isCreating, setCreating] = useState(false);
  const register = useRfiRegister(user, projectId, view);
  const rows = register.data?.pages.flatMap((page) => page.data) ?? [];

  // A company that only reads has nothing waiting for it, ever: on arrival it gets everything.
  const arrived = useRef(false);
  const isRead = register.isSuccess;
  const opensOnAll = view.view === undefined && rows.length === 0 && !can(RFI_PERMISSIONS.create);
  useEffect(() => {
    if (arrived.current || !isRead) return;
    arrived.current = true;
    if (opensOnAll) void navigate({ to: '.', search: { view: 'all' }, replace: true });
  }, [isRead, opensOnAll, navigate]);

  const columns: readonly DataTableColumn<RfiResponse>[] = [
    {
      key: 'ref',
      header: t('rfi.column.ref'),
      cell: (row) => (
        <Link
          to={RECORD_PATH}
          params={{ projectId, rfiId: row.id }}
          className="inline-flex min-h-11 items-center font-medium whitespace-nowrap text-accent-text underline-offset-4 hover:underline"
        >
          {row.reference === null ? t('rfi.noRef') : <bdi>{row.reference}</bdi>}
        </Link>
      ),
    },
    { key: 'subject', header: t('rfi.column.subject'), cell: (row) => <bdi>{row.subject}</bdi> },
    {
      key: 'state',
      header: t('rfi.column.state'),
      cell: (row) => <RfiStateBadge state={row.state} />,
    },
    {
      key: 'heldBy',
      header: t('rfi.column.heldBy'),
      cell: (row) => <bdi>{holderOf(row) ?? '–'}</bdi>,
    },
    {
      key: 'due',
      header: t('rfi.column.due'),
      cell: (row) =>
        row.dueDate === null ? (
          '–'
        ) : (
          <span className="flex flex-wrap items-center gap-x-2">
            {format.dateTime(dueMoment(row.dueDate))}
            <DueIn rfi={row} />
          </span>
        ),
    },
  ];

  const empty =
    view.view === 'late' ? (
      <EmptyState headingLevel={2} title={t('rfi.noneLate')} />
    ) : view.state !== undefined ? (
      <EmptyState headingLevel={2} title={t('rfi.noneInState')} />
    ) : view.view === 'all' ? (
      <EmptyState headingLevel={2} title={t('rfi.emptyTitle')} description={t('rfi.emptyBody')} />
    ) : (
      <EmptyState
        headingLevel={2}
        title={t('rfi.nothingWaitingTitle')}
        action={
          <Button
            variant="secondary"
            onClick={() => {
              void navigate({ to: '.', search: { view: 'all' }, replace: true });
            }}
          >
            {t('rfi.showAll')}
          </Button>
        }
      />
    );

  return (
    <>
      <PageHeader
        title={t('rfi.title')}
        actions={
          can(RFI_PERMISSIONS.create) && (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              {t('rfi.new')}
            </Button>
          )
        }
      />
      <ViewTabs view={view} />
      {view.view === 'all' && <StateFilter view={view} />}
      {register.error && (
        <ErrorState
          title={t('rfi.errorTitle')}
          error={register.error}
          onRetry={() => void register.refetch()}
          className="mb-4"
        />
      )}
      {(!register.error || rows.length > 0) && (
        <DataTable
          caption={t('rfi.tableCaption')}
          isCaptionHidden
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          isLoading={register.isPending}
          emptyState={empty}
          footer={
            rows.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <p role="status" className="text-text-muted">
                  {t(register.hasNextPage ? 'rfi.showing' : 'rfi.count', { count: rows.length })}
                </p>
                {register.hasNextPage && (
                  <Button
                    variant="secondary"
                    size="sm"
                    isLoading={register.isFetchingNextPage}
                    onClick={() => void register.fetchNextPage()}
                  >
                    {t('rfi.loadMore')}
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
            void navigate({ to: RECORD_PATH, params: { projectId, rfiId: saved.id } });
          }}
        />
      )}
    </>
  );
}

/** Three views of one register, as links, so that each has an address. */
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
    <nav aria-label={t('rfi.views')} className="mb-4 flex gap-1">
      {tab(t('rfi.waiting'), {})}
      {tab(t('rfi.all'), { view: 'all' })}
      {tab(t('rfi.late'), { view: 'late' })}
    </nav>
  );
}

/** Narrows the whole register to one state; the choice is part of the address. */
function StateFilter({ view }: { readonly view: RegisterView }) {
  const { t } = useTranslation('document-control');
  const navigate = useNavigate();
  return (
    <Select
      label={t('rfi.column.state')}
      className="mb-4 max-w-xs"
      placeholder={t('rfi.anyState')}
      options={RFI_STATES.map((state) => ({ value: state, label: t(`rfi.state.${state}`) }))}
      value={view.state ?? ''}
      onChange={(event) => {
        const search = readView({ view: 'all', state: event.target.value });
        void navigate({ to: '.', search, replace: true });
      }}
    />
  );
}
