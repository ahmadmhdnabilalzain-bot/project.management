import { Suspense, useId, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDownIcon, Skeleton, useDismissible } from '../components/ui';
import { cx } from '../components/ui/class-names';
import { lazyPart } from './lazy-part';
import type { ProjectSwitcherPanel as Panel } from './project-switcher-panel';
import type { Project } from './projects';
import { useCut } from './use-cut';

// The panel is only needed once the switcher is opened, so it stays out of the initial bundle.
const ProjectSwitcherPanel = lazyPart<ComponentProps<typeof Panel>>(
  async () => (await import('./project-switcher-panel')).ProjectSwitcherPanel,
  PanelMissing,
);

function PanelMissing() {
  const { t } = useTranslation('shell');
  return (
    <p role="status" className="p-3 text-sm text-text-muted">
      {t('projects.listMissing')}
    </p>
  );
}

export interface ProjectSwitcherProps {
  readonly projects: readonly Project[];
  readonly selectedId: string | undefined;
  /** Name of the shown project when the list does not hold it. */
  readonly selectedName?: string | undefined;
  readonly selectedCode?: string | undefined;
  readonly onSelect: (projectId: string) => void;
  readonly isLoading?: boolean;
  readonly error?: unknown;
}

/** Top-bar control to pick the project the user works in. Presentational: the data arrives as props. */
export function ProjectSwitcher({
  projects,
  selectedId,
  selectedName,
  selectedCode,
  onSelect,
  isLoading = false,
  error,
}: ProjectSwitcherProps) {
  const { t } = useTranslation('shell');
  const { isOpen, toggle, close, containerRef, triggerRef } = useDismissible();
  const panelId = useId();
  const selected = projects.find((project) => project.id === selectedId);
  const name = selected?.name ?? selectedName;
  const code = selected?.code ?? selectedCode;
  const [nameRef, isCut] = useCut(name);
  const showsCode = isCut && code !== undefined;

  return (
    <div ref={containerRef} className="relative min-w-0">
      <button
        ref={triggerRef}
        type="button"
        className="flex min-h-11 max-w-full items-center gap-2 rounded-control border border-divider-strong px-3 py-1.5 text-sm font-medium text-text transition-colors duration-(--dur-fast) ease-out hover:bg-surface-2 md:min-h-9"
        aria-expanded={isOpen}
        aria-controls={panelId}
        aria-label={t('projects.select')}
        onClick={toggle}
      >
        {/* A name with no room is shown as the project's code. The name keeps its place under
            it, so that the control does not change size and the two cannot alternate. */}
        <span className="relative min-w-0" title={name}>
          {/* The direction of the name decides on which side a long one is cut. */}
          <span ref={nameRef} dir="auto" className={cx('block truncate', showsCode && 'invisible')}>
            {name ?? t('projects.none')}
          </span>
          {showsCode && (
            <bdi className="absolute inset-0 overflow-hidden whitespace-nowrap text-start">
              {code}
            </bdi>
          )}
        </span>
        <ChevronDownIcon className="size-4 shrink-0" />
      </button>
      {isOpen && (
        <div
          id={panelId}
          className="absolute start-0 top-full z-10 mt-1 w-72 rounded-panel border border-card-line bg-raised p-1 text-text shadow-elev-2 max-md:fixed max-md:inset-x-4 max-md:top-auto max-md:w-auto"
        >
          <Suspense
            fallback={
              <div role="status" className="flex flex-col gap-2 p-3">
                <span className="sr-only">{t('projects.loading')}</span>
                <Skeleton className="h-9 w-full" />
                <Skeleton className="h-9 w-full" />
              </div>
            }
          >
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
