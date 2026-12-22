import { partyTypeSchema } from '@pm/contracts';
import { Link, Outlet } from '@tanstack/react-router';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api/errors';
import { Card, ChevronIcon, ErrorState, Heading, PageHeader } from '../components/ui';
import { useSignedInUser } from '../features/auth/session-context';
import { NotFoundPage } from '../routes/not-found-page';
import { useDocumentTitle } from '../shell/use-document-title';
import { useVisibleEntries } from '../shell/visible-entries';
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

  return (
    <>
      <PageHeader title={project.name} />
      <Card className="mb-6">
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
          {project.code && (
            <>
              <dt className="text-text-muted">{t('project.code')}</dt>
              <dd>
                <bdi>{project.code}</bdi>
              </dd>
            </>
          )}
          {company && (
            <>
              <dt className="text-text-muted">{t('project.company')}</dt>
              <dd>
                <bdi>{company.name}</bdi>
              </dd>
            </>
          )}
          {partyType.success && (
            <>
              <dt className="text-text-muted">{t('project.role')}</dt>
              <dd>{t(`partyType.${partyType.data}`)}</dd>
            </>
          )}
        </dl>
      </Card>
      <ProjectSections />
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
      <Heading level={2} id={headingId} className="mb-3 text-lg">
        {t('project.sections')}
      </Heading>
      {sections.length === 0 ? (
        <p className="text-text-muted">{t('project.noSections')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {sections.map(({ entry, to }) => (
            <li key={entry.id}>
              <Link
                to={to}
                className="flex min-h-14 items-center gap-3 rounded-card border border-card-line bg-surface px-4 py-3 shadow-elev-1 transition-colors duration-(--dur-fast) ease-out hover:border-text hover:bg-surface-2"
              >
                <entry.icon className="size-5 shrink-0 text-text-muted" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium">{t(entry.labelKey)}</span>
                  <span className="text-sm text-text-muted">{t(entry.descriptionKey)}</span>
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
