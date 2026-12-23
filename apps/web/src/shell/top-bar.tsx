import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { lazy, Suspense, useEffect } from 'react';
import { PRODUCT_NAME } from '../brand';
import { Lockup } from '../components/ui';
import { useLanguage } from '../i18n/use-language';
import { LanguageSwitch } from './language-switch';
import { MobileNav } from './mobile-nav';
import { ProjectSwitcher } from './project-switcher';
import { useProjects, useShownProject } from './projects';
import { rememberProject } from '../api/last-project';
import { SwitchPerson } from './switch-person';
import { useSignedInUser } from '../features/auth/session-context';
import { useProjectId } from './use-project-id';
import { UserMenu } from './user-menu';

/**
 * Its own chunk: the frame must not wait for it, and the initial bundle has no room to spare.
 * Without a signal it may not arrive; then the header has no bell until a reload, and the page,
 * with whatever is being written on it, stays.
 */
const NotificationBell = lazy(async () => {
  const module = await import('../features/notifications/notification-bell').catch(() => undefined);
  return { default: module?.NotificationBell ?? (() => null) };
});

export function TopBar() {
  const language = useLanguage();
  const { projects, isLoading, error } = useProjects();
  const selectedId = useProjectId();
  const shown = useShownProject();
  const shownId = shown?.projectId;
  const { identityId } = useSignedInUser();
  useEffect(() => {
    if (shownId) rememberProject(identityId, shownId);
  }, [identityId, shownId]);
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
          className="flex min-h-11 shrink-0 items-center rounded-control max-md:hidden print:flex"
        >
          <Lockup className="text-[1.375rem]" isShortOnTablets />
        </Link>
        <ProjectSwitcher
          projects={projects}
          selectedId={selectedId}
          selectedName={shown?.name}
          selectedCode={shown?.code ?? undefined}
          onSelect={openProject}
          isLoading={isLoading}
          error={error}
        />
      </div>
      <div className="flex shrink-0 items-center gap-1 md:gap-3">
        <SwitchPerson />
        <LanguageSwitch />
        {/* The space is kept, so that nothing moves when the bell arrives. */}
        <Suspense fallback={<span aria-hidden="true" className="size-11 md:size-9" />}>
          <NotificationBell />
        </Suspense>
        <UserMenu />
      </div>
    </header>
  );
}
