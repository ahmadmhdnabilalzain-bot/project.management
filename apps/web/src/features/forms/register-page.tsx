import type { FormSubmissionSummary } from '@pm/contracts';
import { Link, Navigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  buttonStyles,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { NEW_PATH, RECORD_PATH } from './paths';
import { FORM_PERMISSIONS } from './permissions';
import { useSubmissions } from './queries';
import { useWords } from './words';

/** The forms the caller's company has filled in on the project, newest first. */
export function RegisterPage() {
  const can = useCan();
  const projectId = useProjectId() ?? '';
  // A role may fill in a form and read no register: choosing a form is its page.
  if (!can(FORM_PERMISSIONS.view)) {
    return <Navigate to={NEW_PATH} params={{ projectId }} replace />;
  }
  return <Register />;
}

function Register() {
  const { t } = useTranslation('forms');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const can = useCan();
  const register = useSubmissions(user, projectId);
  const rows = register.data?.pages.flatMap((page) => page.items) ?? [];
  const columns = useColumns(projectId);
  const start = can(FORM_PERMISSIONS.create) && (
    <Link to={NEW_PATH} params={{ projectId }} className={buttonStyles('primary')}>
      {t('register.start')}
    </Link>
  );

  return (
    <>
      <PageHeader title={t('title')} actions={start} />
      {register.error && (
        <ErrorState
          title={t('register.errorTitle')}
          error={register.error}
          onRetry={() => void register.refetch()}
          className="mb-4"
        />
      )}
      {(!register.error || rows.length > 0) && (
        <DataTable
          caption={t('title')}
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          isLoading={register.isPending}
          emptyState={
            <EmptyState
              headingLevel={2}
              title={t('register.empty')}
              description={t('register.emptyBody')}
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
                {t('register.loadMore')}
              </Button>
            )
          }
        />
      )}
    </>
  );
}

function useColumns(projectId: string) {
  const { t } = useTranslation('forms');
  const words = useWords();
  const format = useFormatters();
  return [
    {
      key: 'ref',
      header: t('register.ref'),
      cell: (row: FormSubmissionSummary) => (
        <Link
          to={RECORD_PATH}
          params={{ projectId, submissionId: row.id }}
          className="inline-flex min-h-6 items-center font-medium whitespace-nowrap text-accent-text hover:underline max-md:min-h-11 max-md:underline"
        >
          <bdi>{row.ref}</bdi>
        </Link>
      ),
    },
    {
      key: 'form',
      header: t('register.form'),
      cell: (row: FormSubmissionSummary) => <bdi>{words(row.title)}</bdi>,
    },
    {
      key: 'status',
      header: t('register.status'),
      cell: (row: FormSubmissionSummary) => (
        <Badge tone={row.status === 'draft' ? 'neutral' : 'success'}>
          {t(`status.${row.status}`)}
        </Badge>
      ),
    },
    {
      key: 'date',
      header: t('register.date'),
      cell: (row: FormSubmissionSummary) => format.date(new Date(row.submittedAt ?? row.createdAt)),
    },
  ];
}
