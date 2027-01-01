import { DECISION_STATES, type DecisionResponse } from '@pm/contracts';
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
import { DecisionStateBadge, LateBadge, useBilingual } from './decision-text';
import { DraftDialog } from './draft-dialog';
import { DECISION_PERMISSIONS } from './permissions';
import { useDecisionRegister } from './queries';
import { readView, type RegisterView } from './register-view';

export const RECORD_PATH = '/projects/$projectId/client-decisions/$decisionId';

/** The log of client decisions. It opens on what the caller's company has to decide. */
export function RegisterPage() {
  const { t } = useTranslation('decisions');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const view = readView(useSearch({ strict: false }));
  const navigate = useNavigate();
  const can = useCan();
  const format = useFormatters();
  const pick = useBilingual();
  const [isCreating, setCreating] = useState(false);
  const register = useDecisionRegister(user, projectId, view);
  const rows = register.data?.pages.flatMap((page) => page.data) ?? [];

  // Who has nothing to decide on arrival, such as the company that asks, gets the whole log.
  const arrived = useRef(false);
  const isRead = register.isSuccess;
  const opensOnAll = view.view === undefined && rows.length === 0;
  useEffect(() => {
    if (arrived.current || !isRead) return;
    arrived.current = true;
    if (opensOnAll) void navigate({ to: '.', search: { view: 'all' }, replace: true });
  }, [isRead, opensOnAll, navigate]);

  const columns: readonly DataTableColumn<DecisionResponse>[] = [
    {
      key: 'ref',
      header: t('column.ref'),
      cell: (row) => (
        <Link
          to={RECORD_PATH}
          params={{ projectId, decisionId: row.id }}
          className="inline-flex min-h-11 items-center font-medium whitespace-nowrap text-accent-text underline-offset-4 hover:underline"
        >
          {row.reference === null ? t('noRef') : <bdi>{row.reference}</bdi>}
        </Link>
      ),
    },
    {
      key: 'title',
      header: t('column.title'),
      cell: (row) => <bdi>{pick(row.titleEn, row.titleAr)}</bdi>,
    },
    {
      key: 'state',
      header: t('column.state'),
      cell: (row) => <DecisionStateBadge status={row.status} />,
    },
    {
      key: 'askedOf',
      header: t('column.askedOf'),
      cell: (row) => <bdi>{row.addressedOrganisationName}</bdi>,
    },
    {
      key: 'due',
      header: t('column.due'),
      cell: (row) => (
        <span className="flex flex-wrap items-center gap-x-2">
          {format.date(new Date(row.dueDate))}
          <LateBadge decision={row} />
        </span>
      ),
    },
  ];

  const empty =
    view.view === 'late' ? (
      <EmptyState headingLevel={2} title={t('noneLate')} />
    ) : view.state !== undefined ? (
      <EmptyState headingLevel={2} title={t('noneInState')} />
    ) : view.view === 'all' ? (
      <EmptyState headingLevel={2} title={t('emptyTitle')} description={t('emptyBody')} />
    ) : (
      <EmptyState
        headingLevel={2}
        title={t('nothingToDecide')}
        action={
          <Button
            variant="secondary"
            onClick={() => {
              void navigate({ to: '.', search: { view: 'all' }, replace: true });
            }}
          >
            {t('showAll')}
          </Button>
        }
      />
    );

  return (
    <>
      <PageHeader
        title={t('title')}
        actions={
          can(DECISION_PERMISSIONS.create) && (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              {t('new')}
            </Button>
          )
        }
      />
      <ViewTabs view={view} />
      {view.view === 'all' && <StateFilter view={view} />}
      {register.error && (
        <ErrorState
          title={t('errorTitle')}
          error={register.error}
          onRetry={() => void register.refetch()}
          className="mb-4"
        />
      )}
      {(!register.error || rows.length > 0) && (
        <DataTable
          caption={t('title')}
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
                  {t(register.hasNextPage ? 'showing' : 'count', { count: rows.length })}
                </p>
                {register.hasNextPage && (
                  <Button
                    variant="secondary"
                    size="sm"
                    isLoading={register.isFetchingNextPage}
                    onClick={() => void register.fetchNextPage()}
                  >
                    {t('loadMore')}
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
            void navigate({ to: RECORD_PATH, params: { projectId, decisionId: saved.id } });
          }}
        />
      )}
    </>
  );
}

/** Three views of one register, as links, so that each has an address. */
function ViewTabs({ view }: { readonly view: RegisterView }) {
  const { t } = useTranslation('decisions');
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
    <nav aria-label={t('views')} className="mb-4 flex gap-1">
      {tab(t('mine'), {})}
      {tab(t('all'), { view: 'all' })}
      {tab(t('late'), { view: 'late' })}
    </nav>
  );
}

/** Narrows the whole log to one state; the choice is part of the address. */
function StateFilter({ view }: { readonly view: RegisterView }) {
  const { t } = useTranslation('decisions');
  const navigate = useNavigate();
  return (
    <Select
      label={t('column.state')}
      className="mb-4 max-w-xs"
      placeholder={t('anyState')}
      options={DECISION_STATES.map((state) => ({ value: state, label: t(`state.${state}`) }))}
      value={view.state ?? ''}
      onChange={(event) => {
        const search = readView({ view: 'all', state: event.target.value });
        void navigate({ to: '.', search, replace: true });
      }}
    />
  );
}
