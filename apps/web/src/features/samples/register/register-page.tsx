import { APPROVED_SAMPLE_STATUSES, type ApprovedSample } from '@pm/contracts';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  Select,
  TextField,
  type DataTableColumn,
} from '../../../components/ui';
import { useDocumentTitle } from '../../../shell/use-document-title';
import { useProjectId } from '../../../shell/use-project-id';
import { useSignedInUser } from '../../auth/session-context';
import { useLocalName } from '../names';
import { useChoices, useRegister } from './queries';
import { readView, type RegisterView } from './register-view';
import { Standing, useMaterialName, usePlacesText } from './standing';

export const ENTRY_PATH = '/projects/$projectId/samples/$approvedSampleId';

/** The approved samples of the project: what may be used, and where each physical sample is. */
export function RegisterPage() {
  const { t } = useTranslation('document-control');
  useDocumentTitle(t('approved.title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const view = readView(useSearch({ strict: false }));
  const register = useRegister(user, projectId, view);
  const rows = register.data?.pages.flatMap((page) => page.data) ?? [];
  const name = useLocalName();
  const materialName = useMaterialName();
  const places = usePlacesText();

  const columns: readonly DataTableColumn<ApprovedSample>[] = [
    {
      key: 'ref',
      header: t('approved.column.ref'),
      cell: (row) => (
        <Link
          to={ENTRY_PATH}
          params={{ projectId, approvedSampleId: row.id }}
          className="inline-flex min-h-11 items-center font-medium whitespace-nowrap text-accent-text underline-offset-4 hover:underline"
        >
          <bdi>{row.ref}</bdi>
        </Link>
      ),
    },
    {
      key: 'material',
      header: t('sample.material'),
      cell: (row) => (
        <>
          <span className="block">
            <bdi>{materialName(row.current) ?? row.current.model}</bdi>
          </span>
          <span className="text-sm text-text-muted">
            <bdi>
              {row.current.manufacturer} · {row.current.model}
            </bdi>
          </span>
        </>
      ),
    },
    { key: 'places', header: t('sample.field.usage'), cell: (row) => <bdi>{places(row)}</bdi> },
    {
      key: 'custody',
      header: t('approved.column.custody'),
      cell: (row) =>
        row.custody === null ? (
          '–'
        ) : (
          <bdi>{row.custody.placeText ?? t(`approved.event.${row.custody.state}`)}</bdi>
        ),
    },
    {
      key: 'approvedBy',
      header: t('approved.column.approvedBy'),
      cell: (row) => <bdi>{name(row.current.approvedBy)}</bdi>,
    },
    {
      key: 'status',
      header: t('approved.column.status'),
      cell: (row) => <Standing status={row.status} />,
    },
  ];

  const isNarrowed = view.q !== undefined || view.place !== undefined || view.status !== undefined;
  return (
    <>
      <PageHeader title={t('approved.title')} description={t('approved.description')} />
      <Filters projectId={projectId} view={view} />
      {register.error && (
        <ErrorState
          title={t('approved.errorTitle')}
          error={register.error}
          onRetry={() => void register.refetch()}
          className="mb-4"
        />
      )}
      {(!register.error || rows.length > 0) && (
        <DataTable
          caption={t('approved.title')}
          isCaptionHidden
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          isLoading={register.isPending}
          emptyState={
            <EmptyState
              headingLevel={2}
              title={t(isNarrowed ? 'approved.noneFound' : 'approved.emptyTitle')}
              {...(isNarrowed ? {} : { description: t('approved.emptyBody') })}
            />
          }
          footer={
            register.hasNextPage && (
              <Button
                variant="secondary"
                size="sm"
                isLoading={register.isFetchingNextPage}
                onClick={() => void register.fetchNextPage()}
              >
                {t('approved.loadMore')}
              </Button>
            )
          }
        />
      )}
    </>
  );
}

function Filters({ projectId, view }: { readonly projectId: string; readonly view: RegisterView }) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const navigate = useNavigate();
  const name = useLocalName();
  const { data } = useChoices(user, projectId);
  const [text, setText] = useState(view.q ?? '');
  const show = (changed: Record<string, string>) => {
    void navigate({ to: '.', search: readView({ ...view, ...changed }), replace: true });
  };
  const search = (event: SyntheticEvent) => {
    event.preventDefault();
    show({ q: text.trim() });
  };

  return (
    <div className="mb-4 flex flex-wrap items-end gap-3">
      <form role="search" onSubmit={search} className="flex items-end gap-2">
        <TextField
          label={t('approved.search')}
          type="search"
          dir="auto"
          maxLength={100}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
        <Button type="submit" variant="secondary">
          {t('approved.searchButton')}
        </Button>
      </form>
      <Select
        label={t('approved.column.status')}
        options={APPROVED_SAMPLE_STATUSES.map((status) => ({
          value: status,
          label: t(`approved.status.${status}`),
        }))}
        value={view.status ?? 'current'}
        onChange={(event) => {
          show({ status: event.target.value });
        }}
      />
      {data && data.locations.length > 0 && (
        <Select
          label={t('approved.place')}
          placeholder={t('approved.anyPlace')}
          options={data.locations.map((place) => ({
            value: place.id,
            label: `${place.code} · ${name(place)}`,
          }))}
          value={view.place ?? ''}
          onChange={(event) => {
            show({ place: event.target.value });
          }}
        />
      )}
    </div>
  );
}
