import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { PRODUCT_DESCRIPTOR, PRODUCT_NAME } from '../brand';
import { Wordmark } from '../components/ui';
import { useLanguage } from '../i18n/use-language';
import { MobileNav } from './mobile-nav';
import { ProjectSwitcher } from './project-switcher';
import { useProjects, useShownProject } from './projects';
import { SwitchPerson } from './switch-person';
import { useProjectId } from './use-project-id';
import { UserMenu } from './user-menu';

/** Its own chunk: the frame must not wait for it, and the initial bundle has no room to spare. */
const NotificationBell = lazy(async () => ({
  default: (await import('../features/notifications/notification-bell')).NotificationBell,
}));

export function TopBar() {
  const language = useLanguage();
  const { projects, isLoading, error } = useProjects();
  const selectedId = useProjectId();
  const shown = useShownProject();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const navigate = useNavigate();

  /** Keeps the section (document control, quality...) but not a record of the other project. */
  function openProject(projectId: string) {
    const section = selectedId === undefined ? undefined : pathname.split('/')[3];
    const encoded = encodeURIComponent(projectId);
    void navigate({ to: section ? `/projects/${encoded}/${section}` : `/projects/${encoded}` });
  }

  return (
    <header className="flex items-center justify-between gap-2 border-b border-divider bg-canvas px-4 py-2 text-text md:gap-4">
      <div className="flex min-w-0 items-center gap-1 md:gap-4">
        <MobileNav />
        <Link
          to="/"
          aria-label={PRODUCT_NAME[language]}
          className="flex min-h-11 items-center gap-3 rounded-control max-md:hidden"
        >
          <Wordmark />
          <span className="border-s border-divider-strong ps-3 text-sm text-text-muted">
            {PRODUCT_DESCRIPTOR[language]}
          </span>
        </Link>
        <ProjectSwitcher
          projects={projects}
          selectedId={selectedId}
          selectedName={shown?.name}
          onSelect={openProject}
          isLoading={isLoading}
          error={error}
        />
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <SwitchPerson />
        {/* The space is kept, so that nothing moves when the bell arrives. */}
        <Suspense fallback={<span aria-hidden="true" className="size-11 md:size-9" />}>
          <NotificationBell />
        </Suspense>
        <UserMenu />
      </div>
    </header>
  );
}
