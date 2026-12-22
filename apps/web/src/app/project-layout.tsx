import { Outlet } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api/errors';
import { ErrorState, PageHeader } from '../components/ui';
import { NotFoundPage } from '../routes/not-found-page';
import { useDocumentTitle } from '../shell/use-document-title';
import { useCurrentProject } from './current-project';
import { RoutePending } from './route-pending';

/** Every page of a project is shown only once the server has said the person has a seat on it. */
export function ProjectLayout() {
  const { t } = useTranslation('shell');
  const { project, error, retry } = useCurrentProject();

  if (project) {
    return (
      <>
        {project.suspended && (
          <p
            role="status"
            className="mb-4 rounded-card border border-attention-line bg-attention-tint p-4 text-attention"
          >
            {t('project.suspended')}
          </p>
        )}
        <Outlet />
      </>
    );
  }
  // 404 covers both "no such project" and "not yours": the server does not say which.
  if (error instanceof ApiError && error.status === 404) return <NotFoundPage />;
  if (error) {
    return <ErrorState title={t('project.errorTitle')} error={error} onRetry={retry} />;
  }
  return <RoutePending />;
}

/** The front page of a project: its name, with the sections in the menu. */
export function ProjectHomePage() {
  const { t } = useTranslation('shell');
  const { project } = useCurrentProject();
  const name = project?.name ?? '';
  useDocumentTitle(name);
  return <PageHeader title={name} description={t('project.home')} />;
}
