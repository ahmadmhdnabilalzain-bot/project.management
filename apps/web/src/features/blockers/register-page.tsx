import { Link, Navigate, useNavigate, useSearch } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Button, buttonStyles, EmptyState, ErrorState, PageHeader } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { FilterBar } from './filter-bar';
import { NEW_PATH } from './paths';
import { BLOCKER_PERMISSIONS } from './permissions';
import { useBlockerRegister, useDirectory } from './queries';
import { RegisterTable } from './register-table';
import { readView, type RegisterView } from './register-view';

/** The blockers of the project. It opens on the open ones. */
export function RegisterPage() {
  const can = useCan();
  const projectId = useProjectId() ?? '';
  // A role may raise a blocker and read no register, a foreman for one: the form is their page.
  if (!can(BLOCKER_PERMISSIONS.view)) {
    return <Navigate to={NEW_PATH} params={{ projectId }} replace />;
  }
  return <Register />;
}

function Register() {
  const { t } = useTranslation('blockers');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const view = readView(useSearch({ strict: false }));
  const navigate = useNavigate();
  const can = useCan();
  const directory = useDirectory(user, projectId);
  const register = useBlockerRegister(user, projectId, view);
  const rows = register.data?.pages.flatMap((page) => page.items) ?? [];
  const mayRaise = can(BLOCKER_PERMISSIONS.create) && directory.data?.me.canRaise === true;

  const apply = (next: RegisterView) => {
    void navigate({ to: '.', search: readView(next), replace: true });
  };

  return (
    <>
      <PageHeader
        title={t('title')}
        actions={
          mayRaise && (
            <Link to={NEW_PATH} params={{ projectId }} className={buttonStyles('primary')}>
              {t('raise')}
            </Link>
          )
        }
      />
      <FilterBar view={view} directory={directory.data} onChange={apply} />
      {(register.error ?? directory.error) && (
        <ErrorState
          title={t('register.errorTitle')}
          error={register.error ?? directory.error}
          onRetry={() => {
            void register.refetch();
            void directory.refetch();
          }}
          className="mb-4"
        />
      )}
      {(!register.error || rows.length > 0) && (
        <RegisterTable
          projectId={projectId}
          organisationId={user.organisationId}
          directory={directory.data}
          rows={rows}
          isLoading={register.isPending || directory.isPending}
          empty={
            <EmptyState
              headingLevel={2}
              title={t('register.emptyTitle')}
              description={t('register.emptyBody')}
              action={
                Object.keys(view).length > 0 && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      apply({});
                    }}
                  >
                    {t('register.clear')}
                  </Button>
                )
              }
            />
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
