import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { PRODUCT_DESCRIPTOR, PRODUCT_NAME } from '../brand';
import { Wordmark } from '../components/ui';
import { useLanguage } from '../i18n/use-language';
import { ThemeSwitch } from '../theme/theme-switch';
import { LanguageSwitch } from './language-switch';
import { ProjectSwitcher } from './project-switcher';
import { useProjects } from './projects';
import { useProjectId } from './use-project-id';
import { UserMenu } from './user-menu';

export function TopBar() {
  const language = useLanguage();
  const { projects, isLoading, error } = useProjects();
  const selectedId = useProjectId();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const navigate = useNavigate();

  /** Keeps the section (document control, quality...) but not a record of the other project. */
  function openProject(projectId: string) {
    const section = selectedId === undefined ? undefined : pathname.split('/')[3];
    const encoded = encodeURIComponent(projectId);
    void navigate({ to: section ? `/projects/${encoded}/${section}` : `/projects/${encoded}` });
  }

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-divider bg-canvas px-4 py-2 text-text">
      <div className="flex items-center gap-4">
        <Link
          to="/"
          aria-label={PRODUCT_NAME[language]}
          className="flex min-h-11 items-center gap-3 rounded-control"
        >
          <Wordmark />
          <span className="border-s border-divider-strong ps-3 text-sm text-text-muted max-sm:hidden">
            {PRODUCT_DESCRIPTOR[language]}
          </span>
        </Link>
        <ProjectSwitcher
          projects={projects}
          selectedId={selectedId}
          onSelect={openProject}
          isLoading={isLoading}
          error={error}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <ThemeSwitch />
        <LanguageSwitch />
        <UserMenu />
      </div>
    </header>
  );
}
