import { useShowcaseEntries } from 'virtual:showcase';
import { useIsModuleEnabled } from './module-switches';
import { useNavRegistry, type NavEntry } from './nav-registry';
import { useCan } from './permissions';
import { useProjectId } from './use-project-id';

/** An entry with its link resolved: a project entry gets the project id of the URL, never a literal `$projectId`. */
export interface VisibleEntry {
  readonly entry: NavEntry;
  readonly to: string;
}

/**
 * Entries the user may see: module switched on, and no required permission or one `can` grants.
 * A project entry also needs a project in the URL (the current project), and links to that
 * project. With no project it is hidden.
 */
export function useVisibleEntries(): readonly VisibleEntry[] {
  const registry = useNavRegistry();
  const can = useCan();
  const isEnabled = useIsModuleEnabled();
  const projectId = useProjectId();
  // Empty outside the demo build.
  const showcase = useShowcaseEntries();
  const visible = [...registry.entries(), ...showcase]
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
    .filter((entry) => isEnabled(entry.moduleId))
    .filter((entry) => entry.requiredPermission === undefined || can(entry.requiredPermission))
    .flatMap((entry): VisibleEntry[] => {
      const inProject = projectId !== undefined && projectId !== '';
      if (entry.scope === 'app' && !(inProject && entry.projectTo)) {
        return [{ entry, to: entry.to }];
      }
      if (!inProject) return [];
      const to = entry.scope === 'app' ? (entry.projectTo ?? entry.to) : entry.to;
      return [{ entry, to: to.replace('$projectId', encodeURIComponent(projectId)) }];
    });
  const replaced = new Set(visible.map(({ entry }) => entry.replaces));
  return visible.filter(({ entry }) => !replaced.has(entry.id));
}
