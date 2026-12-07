import { useTranslation } from 'react-i18next';
import { EmptyState, ErrorState, Skeleton } from '../components/ui';
import { withNamespace } from '../i18n/lazy-namespace';
import arProjects from '../locales/ar/projects.json';
import enProjects from '../locales/en/projects.json';
import type { Project } from './projects';

export interface ProjectSwitcherPanelProps {
  readonly projects: readonly Project[];
  readonly selectedId: string | undefined;
  readonly onSelect: (projectId: string) => void;
  readonly isLoading: boolean;
  readonly error: unknown;
}

/** The open panel of the project switcher: loading, error, empty and list states. Loaded when first opened. */
function Panel({
  projects,
  selectedId,
  onSelect,
  isLoading,
  error,
}: ProjectSwitcherPanelProps) {
  const { t } = useTranslation('projects');
  return (
    <>
      {isLoading && (
        <div role="status" className="flex flex-col gap-2 p-3">
          <span className="sr-only">{t('loading')}</span>
          <Skeleton />
          <Skeleton />
        </div>
      )}
      {!isLoading && error !== undefined && (
        <ErrorState title={t('errorTitle')} error={error} headingLevel={3} />
      )}
      {!isLoading && error === undefined && projects.length === 0 && (
        <EmptyState
          title={t('emptyTitle')}
          description={t('emptyBody')}
          headingLevel={3}
          className="py-6"
        />
      )}
      {!isLoading && error === undefined && projects.length > 0 && (
        <ul>
          {projects.map((project) => (
            <li key={project.id}>
              <button
                type="button"
                className="flex w-full min-h-9 items-center justify-between gap-2 rounded px-3 py-2 text-start hover:bg-surface-muted aria-[current=true]:bg-brand-50 aria-[current=true]:font-semibold aria-[current=true]:text-brand-800"
                aria-current={project.id === selectedId ? 'true' : undefined}
                onClick={() => {
                  onSelect(project.id);
                }}
              >
                <span>{project.name}</span>
                {project.code && <span className="text-xs text-ink-muted">{project.code}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export const ProjectSwitcherPanel = withNamespace(
  'projects',
  { en: enProjects, ar: arProjects },
  Panel,
);
