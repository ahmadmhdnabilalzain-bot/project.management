import { lazy, Suspense, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDownIcon, useDismissible } from '../components/ui';
import type { Project } from './projects';

// The panel is only needed once the switcher is opened, so it stays out of the initial bundle.
const ProjectSwitcherPanel = lazy(async () => {
  const module = await import('./project-switcher-panel');
  return { default: module.ProjectSwitcherPanel };
});

export interface ProjectSwitcherProps {
  readonly projects: readonly Project[];
  readonly selectedId: string | undefined;
  readonly onSelect: (projectId: string) => void;
  readonly isLoading?: boolean;
  readonly error?: unknown;
}

/** Top-bar control to pick the project the user works in. Presentational: the data arrives as props. */
export function ProjectSwitcher({
  projects,
  selectedId,
  onSelect,
  isLoading = false,
  error,
}: ProjectSwitcherProps) {
  const { t } = useTranslation('shell');
  const { isOpen, toggle, close, containerRef, triggerRef } = useDismissible();
  const panelId = useId();
  const selected = projects.find((project) => project.id === selectedId);

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        className="flex min-h-9 items-center gap-2 rounded-control px-3 py-1.5 text-sm font-medium hover:bg-white/10"
        aria-expanded={isOpen}
        aria-controls={panelId}
        aria-label={t('projects.select')}
        onClick={toggle}
      >
        <span>{selected ? selected.name : t('projects.none')}</span>
        <ChevronDownIcon className="size-4 shrink-0" />
      </button>
      {isOpen && (
        <div
          id={panelId}
          className="on-light absolute start-0 top-full z-10 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-control border border-line bg-surface p-1 text-ink shadow-popover"
        >
          <Suspense fallback={null}>
            <ProjectSwitcherPanel
              projects={projects}
              selectedId={selectedId}
              isLoading={isLoading}
              error={error}
              onSelect={(projectId) => {
                onSelect(projectId);
                close();
                triggerRef.current?.focus();
              }}
            />
          </Suspense>
        </div>
      )}
    </div>
  );
}
