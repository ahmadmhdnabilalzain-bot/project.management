import type { Drawing } from '@pm/contracts';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  buttonStyles,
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
import { useDrawingRegister } from './drawing-queries';
import { useDrawingText } from './drawing-text';
import { RegisterFilterBar } from './register-filter-bar';
import { readFilters, type RegisterFilters } from './register-filters';

const DRAWING_PATH = '/projects/$projectId/document-control/drawings/$drawingId';

/** The drawing register: what exists, and which revision is current. */
export function RegisterPage() {
  const { t } = useTranslation('document-control');
  useDocumentTitle(t('register.title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const can = useCan();
  const filters = readFilters(useSearch({ strict: false }));
  const navigate = useNavigate();
  const register = useDrawingRegister(user, projectId, filters);
  const rows = register.data?.pages.flatMap((page) => page.data) ?? [];
  const isFiltered = Object.keys(filters).length > 0;

  const apply = (next: RegisterFilters) => {
    void navigate({ to: '.', search: readFilters(next), replace: true });
  };

  return (
    <>
      <PageHeader
        title={t('register.title')}
        {...(can('drawing:create')
          ? {
              actions: (
                <Link
                  to="/projects/$projectId/document-control/add"
                  params={{ projectId }}
                  className={buttonStyles('primary')}
                >
                  {t('add.title')}
                </Link>
              ),
            }
          : {})}
      />
      <RegisterFilterBar filters={filters} onChange={apply} />
      {register.error && (
        <ErrorState
          title={t('register.errorTitle')}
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
          empty={
            isFiltered ? (
              <EmptyState
                headingLevel={2}
                title={t('register.noMatchTitle')}
                action={
                  <Button
                    variant="secondary"
                    onClick={() => {
                      apply({});
                    }}
                  >
                    {t('register.clear')}
                  </Button>
                }
              />
            ) : (
              <EmptyState
                headingLevel={2}
                title={t('register.emptyTitle')}
                description={t('register.emptyBody')}
              />
            )
          }
          footer={
            rows.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <p role="status" className="text-text-muted">
                  {t(register.hasNextPage ? 'register.showing' : 'register.count', {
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
                    {t('register.loadMore')}
                  </Button>
                )}
              </div>
            )
          }
        />
      )}
    </>
  );
}

/** Current or not published; with the code where there is no revision column beside it. */
function CurrentBadge({
  drawing,
  hasCode = false,
}: {
  readonly drawing: Drawing;
  readonly hasCode?: boolean;
}) {
  const { t } = useTranslation('document-control');
  if (drawing.status === 'void') return <Badge>{t('register.void')}</Badge>;
  if (drawing.contractRevisionPending) {
    const code = drawing.currentRevision?.code;
    return (
      <Badge tone="warning">
        <span>
          {hasCode && code !== undefined && (
            <>
              <bdi>{code}</bdi> ·{' '}
            </>
          )}
          {t('construction.pending')}
        </span>
      </Badge>
    );
  }
  if (!drawing.currentRevision) return <Badge>{t('register.notPublished')}</Badge>;
  return (
    <Badge tone="success">
      {/* One text node with one separator: the badge spaces its children apart. */}
      <span>
        {hasCode && (
          <>
            <bdi>{drawing.currentRevision.code}</bdi> ·{' '}
          </>
        )}
        {t('register.current')}
      </span>
    </Badge>
  );
}

interface ResultsProps {
  readonly projectId: string;
  readonly rows: readonly Drawing[];
  readonly isLoading: boolean;
  readonly empty: ReactNode;
  readonly footer: ReactNode;
}

/** A table from tablet width up; on a phone a list with number, revision, title and discipline. */
function Results({ projectId, rows, isLoading, empty, footer }: ResultsProps) {
  const { t } = useTranslation('document-control');
  const isPhone = useMediaQuery(PHONE_QUERY);
  const format = useFormatters();
  const text = useDrawingText();

  const number = (drawing: Drawing) => (
    <span className="flex flex-col items-start">
      <Link
        to={DRAWING_PATH}
        params={{ projectId, drawingId: drawing.id }}
        className="inline-flex min-h-6 items-center font-semibold whitespace-nowrap text-accent-text hover:underline max-md:min-h-11 max-md:underline"
      >
        <bdi>{drawing.ref}</bdi>
      </Link>
      {drawing.sheetNumber !== null && drawing.sheetNumber !== drawing.ref && (
        <span className="text-sm text-text-muted">
          {t('register.onSheet')} <bdi dir="ltr">{drawing.sheetNumber}</bdi>
        </span>
      )}
    </span>
  );

  if (isPhone) {
    if (isLoading) return <Skeleton />;
    if (rows.length === 0) return empty;
    return (
      <div className="overflow-hidden rounded-card border border-card-line bg-surface">
        <ul aria-label={t('register.tableCaption')}>
          {rows.map((drawing) => (
            <li key={drawing.id} className="border-b border-divider p-3 last:border-b-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {number(drawing)}
                <CurrentBadge drawing={drawing} hasCode />
              </div>
              <p>
                <bdi>{text.title(drawing)}</bdi>
              </p>
              <p className="text-sm text-text-muted">
                <bdi>{text.discipline(drawing.disciplineCode)}</bdi>
              </p>
            </li>
          ))}
        </ul>
        {footer && <div className="border-t border-divider p-3">{footer}</div>}
      </div>
    );
  }

  const columns: readonly DataTableColumn<Drawing>[] = [
    { key: 'ref', header: t('column.number'), cell: number },
    {
      key: 'title',
      header: t('column.title'),
      cell: (row) => <bdi className="block min-w-48">{text.title(row)}</bdi>,
    },
    {
      key: 'discipline',
      header: t('column.discipline'),
      cell: (row) => <bdi className="whitespace-nowrap">{text.discipline(row.disciplineCode)}</bdi>,
    },
    {
      key: 'revision',
      header: t('column.revision'),
      cell: (row) => <bdi>{row.currentRevision?.code ?? '–'}</bdi>,
    },
    {
      key: 'status',
      header: t('column.status'),
      cell: (row) => <CurrentBadge drawing={row} />,
    },
    {
      key: 'updated',
      header: t('column.updated'),
      isSortable: true,
      align: 'end',
      cell: (row) => (
        <span className="whitespace-nowrap">{format.date(new Date(row.updatedAt))}</span>
      ),
    },
  ];
  return (
    <DataTable
      caption={t('register.tableCaption')}
      isCaptionHidden
      hasStickyFirstColumn
      columns={columns}
      // The server's one order for the register; see the list route's contract.
      sort={{ key: 'updated', direction: 'descending' }}
      rows={rows}
      getRowId={(row) => row.id}
      isLoading={isLoading}
      emptyState={empty}
      footer={footer}
    />
  );
}
