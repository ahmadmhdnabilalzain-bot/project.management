import { Link, Navigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Card, ChevronIcon, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useProjects } from '../../shell/projects';
import { useDocumentTitle } from '../../shell/use-document-title';

/**
 * Home is a project's page. A person with one project is taken to it, one with several chooses,
 * and one with none has their own work to look at.
 */
export function HomePage() {
  const { t } = useTranslation('dashboard');
  const { projects, isLoading, error } = useProjects();
  useDocumentTitle(t('home.title'));

  if (isLoading) return <Skeleton />;
  if (error) return <ErrorState title={t('home.failed')} error={error} headingLevel={1} />;
  const [only, ...others] = projects;
  if (!only) return <Navigate to="/my-work" replace />;
  if (others.length === 0) {
    return <Navigate to="/projects/$projectId" params={{ projectId: only.id }} replace />;
  }

  return (
    <>
      <PageHeader title={t('home.title')} />
      <ul className="flex max-w-xl flex-col gap-3">
        {projects.map((project) => (
          <li key={project.id}>
            <Card className="relative flex items-center justify-between gap-3 transition-colors duration-(--dur-fast) hover:bg-surface-2">
              <div className="min-w-0">
                {/* The whole card is the link's target. */}
                <Link
                  to="/projects/$projectId"
                  params={{ projectId: project.id }}
                  className="font-medium after:absolute after:inset-0"
                >
                  <bdi>{project.name}</bdi>
                </Link>
                {project.code && (
                  <p className="text-sm text-text-muted">
                    <bdi>{project.code}</bdi>
                  </p>
                )}
              </div>
              <ChevronIcon className="size-4 shrink-0 rtl:-scale-x-100" />
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}
