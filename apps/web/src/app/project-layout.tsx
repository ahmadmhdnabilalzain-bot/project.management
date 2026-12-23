import { PageTitle } from '../components/ui/page-title';
import { partyTypeSchema } from '@pm/contracts';
import { Outlet } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api/errors';
import { ErrorState, Skeleton } from '../components/ui';
import { useSignedInUser } from '../features/auth/session-context';
import { NotFoundPage } from '../routes/not-found-page';
import { useDocumentTitle } from '../shell/use-document-title';
import { useVisibleEntries } from '../shell/visible-entries';
import { useCurrentProject } from './current-project';
import { RoutePending } from './route-pending';

// The figures of the project travel apart from the frame: they are the heavier half of the page.
const ProjectOverview = lazy(async () => ({
  default: (await import('../features/overview/overview.lazy')).Overview,
}));
// Drafts written without a signal are sent while any page of a project is open.
const DraftSender = lazy(async () => ({
  default: (await import('../features/blockers/sender')).DraftSender,
}));
const ProjectFacts = lazy(async () => ({
  default: (await import('../features/overview/overview.lazy')).Facts,
}));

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
        <Suspense fallback={null}>
          <DraftSender />
        </Suspense>
      </>
    );
  }
  // Covers both "no such project" and "not yours": the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return <ErrorState title={t('project.errorTitle')} error={error} onRetry={retry} />;
  }
  return <RoutePending />;
}

/**
 * The front page of a project: what it is, who the caller is on it, and what is going on. Only
 * what the server says.
 */
export function ProjectHomePage() {
  const { t } = useTranslation('shell');
  const { project } = useCurrentProject();
  const user = useSignedInUser();
  useDocumentTitle(project?.name ?? '');
  // The layout above renders this page only once the project has arrived.
  if (!project) return null;

  const company = user.organisations.find(
    (organisation) => organisation.organisationId === project.organisationId,
  );
  // The contract says "string": a type this build does not know is left out, never printed raw.
  const partyType = partyTypeSchema.safeParse(project.partyType);

  const seat = [
    ...(project.code ? [{ label: t('project.code'), value: project.code }] : []),
    ...(company ? [{ label: t('project.company'), value: company.name }] : []),
    ...(partyType.success
      ? [{ label: t('project.role'), value: t(`partyType.${partyType.data}`) }]
      : []),
  ];

  const intro = (
    <header className="flex flex-col gap-3">
      {user.displayName && (
        <p className="text-text-muted">{t('project.hello', { name: user.displayName })}</p>
      )}
      <PageTitle>{project.name}</PageTitle>
      <Suspense fallback={<div className="min-h-6" />}>
        <ProjectFacts project={project} />
      </Suspense>
      <dl className="flex flex-wrap gap-x-8 gap-y-2">
        {seat.map(({ label, value }) => (
          <div key={label}>
            <dt className="text-xs text-text-muted">{label}</dt>
            <dd className="font-medium">
              <bdi>{value}</bdi>
            </dd>
          </div>
        ))}
      </dl>
    </header>
  );

  return (
    <>
      <NoSection />
      <Suspense
        fallback={
          <>
            {intro}
            <Skeleton />
          </>
        }
      >
        <ProjectOverview project={project} intro={intro} />
      </Suspense>
    </>
  );
}

/** The menu lists the sections; the page only speaks up when there is none to list. */
function NoSection() {
  const { t } = useTranslation('shell');
  const isEmpty = !useVisibleEntries().some(({ entry }) => entry.scope === 'project');
  return isEmpty ? <p className="mb-4 text-text-muted">{t('project.noSections')}</p> : null;
}
