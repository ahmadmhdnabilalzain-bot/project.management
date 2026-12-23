import { partyTypeSchema } from '@pm/contracts';
import { Link, Outlet } from '@tanstack/react-router';
import { lazy, Suspense, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api/errors';
import { ChevronIcon, ErrorState, Heading, Skeleton } from '../components/ui';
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
 * The front page of a project: what it is, who the caller is on it, and the sections they can
 * open. Only what the server says; nothing is counted or estimated here.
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

  return (
    <>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <h1 className="text-2xl">
          <bdi>{project.name}</bdi>
        </h1>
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
      <div className="flex flex-col gap-6">
        <Suspense fallback={<Skeleton />}>
          <ProjectOverview project={project} />
        </Suspense>
        <ProjectSections />
      </div>
    </>
  );
}

/** The same entries as the menu: one registry, one permission check. */
function ProjectSections() {
  const { t } = useTranslation('shell');
  const sections = useVisibleEntries().flatMap(({ entry, to }) =>
    entry.scope === 'project' ? [{ entry, to }] : [],
  );
  const headingId = useId();

  return (
    <section aria-labelledby={headingId}>
      <Heading level={2} id={headingId} className="mb-2 text-sm text-text-muted">
        {t('project.sections')}
      </Heading>
      {sections.length === 0 ? (
        <p className="text-text-muted">{t('project.noSections')}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {sections.map(({ entry, to }) => (
            <li key={entry.id}>
              <Link
                to={to}
                className="flex h-full min-h-14 items-center gap-3 rounded-card border border-card-line bg-surface px-4 py-2 transition-colors duration-(--dur-fast) ease-out hover:border-border hover:bg-surface-2"
              >
                <entry.icon className="size-5 shrink-0 text-text-muted" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm font-medium">{t(entry.labelKey)}</span>
                  <span className="text-xs text-text-muted">{t(entry.descriptionKey)}</span>
                </span>
                <ChevronIcon className="size-5 shrink-0 text-text-muted rtl:-scale-x-100" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
