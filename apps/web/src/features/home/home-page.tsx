import { Link, Navigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { lastProject } from '../../api/last-project';
import { Card, ChevronIcon, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useProjects } from '../../shell/projects';
import { useSignedInUser } from '../auth/session-context';
import { useDocumentTitle } from '../../shell/use-document-title';

/**
 * Home is a project's page. A person with one project is taken to it, one with several to the
 * one open last in this tab, or chooses; one with none has their own work to look at.
 */
export function HomePage() {
  const { t } = useTranslation('dashboard');
  const { projects, isLoading, isReading, error, hasList, retry } = useProjects();
  useDocumentTitle(t('home.title'));
  const { identityId } = useSignedInUser();

  if (isLoading) return <Skeleton />;
  if (error && !hasList) {
    return <ErrorState title={t('home.failed')} error={error} headingLevel={1} onRetry={retry} />;
  }
  const [only, ...others] = projects;
  if (!only) return <Navigate to="/my-work" replace />;
  const last = lastProject(identityId);
  const open = others.length === 0 ? only : projects.find((project) => project.id === last);
  // A list being read again may no longer hold it: lead on only from the answer.
  if (open && isReading) return <Skeleton />;
  if (open) return <Navigate to="/projects/$projectId" params={{ projectId: open.id }} replace />;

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
