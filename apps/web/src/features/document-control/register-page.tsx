import { DRAWING_CONTAINERS, DRAWING_TYPES, type Drawing } from '@pm/contracts';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  PHONE_QUERY,
  Select,
  Skeleton,
  TextField,
  useMediaQuery,
  type DataTableColumn,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useDrawingRegister } from './drawing-queries';
import { useDrawingText } from './drawing-text';
import { readFilters, type RegisterFilters } from './register-filters';

const DRAWING_PATH = '/projects/$projectId/document-control/drawings/$drawingId';

/** The drawing register: what exists, and which revision is current. */
export function RegisterPage() {
  const { t } = useTranslation('document-control');
  useDocumentTitle(t('register.title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const filters = readFilters(useSearch({ strict: false }));
  const navigate = useNavigate();
  const register = useDrawingRegister(user, projectId, filters);
  const rows = register.data?.pages.flatMap((page) => page.items) ?? [];
  const isFiltered = Object.keys(filters).length > 0;

  const apply = (next: RegisterFilters) => {
    void navigate({ to: '.', search: readFilters(next), replace: true });
  };

  return (
    <>
      <PageHeader title={t('register.title')} description={t('register.description')} />
      <Filters key={filters.q ?? ''} filters={filters} onChange={apply} />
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
                  {t('register.loaded', { count: rows.length })}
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

function Filters({
  filters,
  onChange,
}: {
  readonly filters: RegisterFilters;
  readonly onChange: (next: RegisterFilters) => void;
}) {
  const { t } = useTranslation('document-control');
  const [text, setText] = useState(filters.q ?? '');
  const [discipline, setDiscipline] = useState(filters.disciplineCode ?? '');

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    onChange({ ...filters, q: text, disciplineCode: discipline });
  };

  return (
    <form role="search" onSubmit={submit} className="mb-4 flex flex-wrap items-end gap-3">
      <TextField
        type="search"
        label={t('filter.search')}
        value={text}
        maxLength={200}
        onChange={(event) => {
          setText(event.target.value);
        }}
        className="min-w-56 flex-1"
      />
      <TextField
        label={t('filter.discipline')}
        value={discipline}
        maxLength={32}
        onChange={(event) => {
          setDiscipline(event.target.value);
        }}
        className="w-32"
      />
      <Select
        label={t('filter.type')}
        value={filters.drawingType ?? ''}
        placeholder={t('filter.all')}
        options={DRAWING_TYPES.map((value) => ({ value, label: t(`type.${value}`) }))}
        onChange={(event) => {
          onChange({
            ...filters,
            drawingType: event.target.value as RegisterFilters['drawingType'],
          });
        }}
      />
      <Select
        label={t('filter.status')}
        value={filters.container ?? ''}
        placeholder={t('filter.all')}
        options={DRAWING_CONTAINERS.map((value) => ({ value, label: t(`container.${value}`) }))}
        onChange={(event) => {
          onChange({ ...filters, container: event.target.value as RegisterFilters['container'] });
        }}
      />
      <Button type="submit" variant="secondary">
        {t('filter.apply')}
      </Button>
    </form>
  );
}

function CurrentBadge({ drawing }: { readonly drawing: Drawing }) {
  const { t } = useTranslation('document-control');
  if (drawing.status === 'void') return <Badge tone="danger">{t('register.void')}</Badge>;
  return drawing.currentRevision ? (
    <Badge tone="success">
      <bdi>{drawing.currentRevision.code}</bdi> · {t('register.current')}
    </Badge>
  ) : (
    <Badge>{t('register.notPublished')}</Badge>
  );
}

interface ResultsProps {
  readonly projectId: string;
  readonly rows: readonly Drawing[];
  readonly isLoading: boolean;
  readonly empty: React.ReactNode;
  readonly footer: React.ReactNode;
}

/** A table from tablet width up; on a phone a list with number, revision, title and discipline. */
function Results({ projectId, rows, isLoading, empty, footer }: ResultsProps) {
  const { t } = useTranslation('document-control');
  const isPhone = useMediaQuery(PHONE_QUERY);
  const format = useFormatters();
  const text = useDrawingText();

  const number = (drawing: Drawing) => (
    <Link
      to={DRAWING_PATH}
      params={{ projectId, drawingId: drawing.id }}
      className="inline-flex min-h-6 items-center font-medium whitespace-nowrap text-accent-text underline max-md:min-h-11"
    >
      <bdi>{drawing.ref}</bdi>
    </Link>
  );

  if (isPhone) {
    if (isLoading) return <Skeleton />;
    if (rows.length === 0) return empty;
    return (
      <div className="rounded-card border border-card-line bg-surface">
        <ul aria-label={t('register.tableCaption')}>
          {rows.map((drawing) => (
            <li key={drawing.id} className="border-b border-divider p-3 last:border-b-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {number(drawing)}
                <CurrentBadge drawing={drawing} />
              </div>
              <p>
                <bdi>{text.title(drawing)}</bdi>
              </p>
              <p className="text-sm text-text-muted">
                <bdi>{drawing.disciplineCode}</bdi> · {text.type(drawing.drawingType)}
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
      cell: (row) => <bdi>{row.disciplineCode}</bdi>,
    },
    {
      key: 'type',
      header: t('column.type'),
      cell: (row) => <span className="whitespace-nowrap">{text.type(row.drawingType)}</span>,
    },
    {
      key: 'revision',
      header: t('column.revision'),
      cell: (row) => <CurrentBadge drawing={row} />,
    },
    {
      key: 'originator',
      header: t('column.originator'),
      cell: (row) => <bdi className="whitespace-nowrap">{row.originatorName}</bdi>,
    },
    {
      key: 'updated',
      header: t('column.updated'),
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
      rows={rows}
      getRowId={(row) => row.id}
      isLoading={isLoading}
      emptyState={empty}
      footer={footer}
    />
  );
}
