import { DOCUMENT_CONTROL_PERMISSIONS, type SubmittalResponse } from '@pm/contracts';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  PHONE_QUERY,
  Skeleton,
  useMediaQuery,
  type DataTableColumn,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { SearchField } from '../document-control/search-field';
import { DraftDialog } from './draft-dialog';
import { readView, type RegisterView } from './register-view';
import { useSubmittalRegister } from './submittal-queries';
import { heldBy, SubmittalStateBadge, useSubmittalTitle } from './submittal-text';

const RECORD_PATH = '/projects/$projectId/document-control/submittals/$submittalId';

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

  const apply = (next: RegisterView) => {
    void navigate({ to: '.', search: readView(next), replace: true });
  };

  const empty = view.q ? (
    <EmptyState headingLevel={2} title={t('register.noMatchTitle')} />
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
          can(DOCUMENT_CONTROL_PERMISSIONS.createSubmittal) && (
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
      {(!register.error || rows.length > 0) && (
        <Results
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
      {tab(t('submittals.waiting'), q, view.view !== 'all')}
      {tab(t('submittals.all'), { ...q, view: 'all' }, view.view === 'all')}
    </nav>
  );
}

interface ResultsProps {
  readonly projectId: string;
  readonly rows: readonly SubmittalResponse[];
  readonly isLoading: boolean;
  readonly empty: ReactNode;
  readonly footer: ReactNode;
}

/** A table from tablet width up; on a phone a list with reference, state, title and holder. */
function Results({ projectId, rows, isLoading, empty, footer }: ResultsProps) {
  const { t } = useTranslation('document-control');
  const isPhone = useMediaQuery(PHONE_QUERY);
  const format = useFormatters();
  const title = useSubmittalTitle();

  const reference = (row: SubmittalResponse) => (
    <Link
      to={RECORD_PATH}
      params={{ projectId, submittalId: row.id }}
      className="inline-flex min-h-6 items-center font-semibold whitespace-nowrap text-accent-text hover:underline max-md:min-h-11 max-md:underline"
    >
      {row.ref === null ? t('submittals.noRef') : <bdi>{row.ref}</bdi>}
    </Link>
  );

  if (isPhone) {
    if (isLoading) return <Skeleton />;
    if (rows.length === 0) return empty;
    return (
      <div className="overflow-hidden rounded-card border border-card-line bg-surface">
        <ul aria-label={t('submittals.tableCaption')}>
          {rows.map((row) => (
            <li key={row.id} className="border-b border-divider p-3 last:border-b-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {reference(row)}
                <SubmittalStateBadge state={row.state} outcomeCode={row.outcomeCode} />
              </div>
              <p>
                <bdi>{title(row)}</bdi>
              </p>
              <p className="text-sm text-text-muted">
                <bdi>{heldBy(row)}</bdi>
              </p>
            </li>
          ))}
        </ul>
        {footer && <div className="border-t border-divider p-3">{footer}</div>}
      </div>
    );
  }

  const columns: readonly DataTableColumn<SubmittalResponse>[] = [
    { key: 'ref', header: t('submittals.column.ref'), cell: reference },
    {
      key: 'title',
      header: t('submittals.column.title'),
      cell: (row) => <bdi className="block min-w-48">{title(row)}</bdi>,
    },
    {
      key: 'kind',
      header: t('submittals.column.kind'),
      cell: (row) => <span className="whitespace-nowrap">{t(`submittals.kind.${row.kind}`)}</span>,
    },
    {
      key: 'state',
      header: t('submittals.column.state'),
      cell: (row) => <SubmittalStateBadge state={row.state} outcomeCode={row.outcomeCode} />,
    },
    {
      key: 'heldBy',
      header: t('submittals.column.heldBy'),
      cell: (row) => <bdi>{heldBy(row)}</bdi>,
    },
    {
      key: 'updated',
      header: t('submittals.column.updated'),
      align: 'end',
      cell: (row) => (
        <span className="whitespace-nowrap">{format.date(new Date(row.updatedAt))}</span>
      ),
    },
  ];
  return (
    <DataTable
      caption={t('submittals.tableCaption')}
      isCaptionHidden
      hasStickyFirstColumn
      columns={columns}
      rows={rows}
      getRowId={(row) => row.id}
      isLoading={isLoading}
      emptyState={empty}
      footer={footer}
    />
  );
}
