import type { MeetingActionResponse } from '@pm/contracts';
import { Link, useSearch } from '@tanstack/react-router';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  type DataTableColumn,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useTranslation } from 'react-i18next';
import { ActionBadges, useActionText } from './action-text';
import { ACTION_PATH } from './paths';
import { useActions } from './queries';
import { readView, type RegisterView, type Tab } from './register-view';

/** The actions of all meeting series that the caller's company was given. */
export function RegisterPage() {
  const { t } = useTranslation('meeting-actions');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const view = readView(useSearch({ strict: false }));
  const format = useFormatters();
  const { text, company } = useActionText();
  const list = useActions(user, projectId, view);
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const day = (iso: string) => format.date(new Date(iso));

  const columns: readonly DataTableColumn<MeetingActionResponse>[] = [
    {
      key: 'ref',
      header: t('column.ref'),
      cell: (row) => (
        <Link
          to={ACTION_PATH}
          params={{ projectId, actionId: row.id }}
          className="inline-flex min-h-11 items-center font-medium whitespace-nowrap text-accent-text underline-offset-4 hover:underline"
        >
          <bdi>{row.ref}</bdi>
        </Link>
      ),
    },
    { key: 'text', header: t('column.text'), cell: (row) => <bdi>{text(row)}</bdi> },
    {
      key: 'company',
      header: t('column.company'),
      cell: (row) => <bdi>{company(row.organisationName)}</bdi>,
    },
    { key: 'due', header: t('column.due'), cell: (row) => day(row.dueOn) },
    { key: 'check', header: t('column.check'), cell: (row) => day(row.checkOn) },
    { key: 'state', header: t('column.state'), cell: (row) => <ActionBadges action={row} /> },
  ];

  return (
    <>
      <PageHeader title={t('title')} />
      <ViewTabs view={view} />
      {list.error && (
        <ErrorState
          title={t('errorTitle')}
          error={list.error}
          onRetry={() => void list.refetch()}
          className="mb-4"
        />
      )}
      {(!list.error || rows.length > 0) && (
        <DataTable
          caption={t('tableCaption')}
          isCaptionHidden
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          isLoading={list.isPending}
          emptyState={<EmptyState headingLevel={2} title={t(`empty.${view.view ?? 'do'}`)} />}
          footer={
            rows.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <p role="status" className="text-text-muted">
                  {t(list.hasNextPage ? 'showing' : 'count', { count: rows.length })}
                </p>
                {list.hasNextPage && (
                  <Button
                    variant="secondary"
                    size="sm"
                    isLoading={list.isFetchingNextPage}
                    onClick={() => void list.fetchNextPage()}
                  >
                    {t('loadMore')}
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

const TABS: readonly Tab[] = [undefined, 'check', 'flagged', 'all'];

/** Four views of one list, as links, so that each has an address. */
function ViewTabs({ view }: { readonly view: RegisterView }) {
  const { t } = useTranslation('meeting-actions');
  return (
    <nav aria-label={t('views')} className="mb-4 flex flex-wrap gap-1">
      {TABS.map((tab) => (
        <Link
          key={tab ?? 'do'}
          to="."
          search={tab === undefined ? {} : { view: tab }}
          replace
          aria-current={view.view === tab ? 'page' : undefined}
          className={`inline-flex min-h-11 items-center border-b-2 px-3 font-medium ${
            view.view === tab
              ? 'border-accent text-text'
              : 'border-transparent text-text-muted hover:text-text'
          }`}
        >
          {t(`tab.${tab ?? 'do'}`)}
        </Link>
      ))}
    </nav>
  );
}
