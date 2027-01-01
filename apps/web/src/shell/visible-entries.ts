import { useShowcaseEntries } from 'virtual:showcase';
import { useCompanyCan } from './company-permissions';
import { useIsModuleEnabled } from './module-switches';
import { useNavRegistry, type NavEntry } from './nav-registry';
import { useCan, useConfirmedProjectId } from './permissions';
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
  const inCompany = useCompanyCan();
  const isEnabled = useIsModuleEnabled();
  const projectId = useProjectId();
  // Home follows only a project the server has confirmed: a lost address must lead away from it.
  const confirmedId = useConfirmedProjectId();
  // Empty outside the demo build.
  const showcase = useShowcaseEntries();
  const visible = [...registry.entries(), ...showcase]
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
    .filter((entry) => isEnabled(entry.moduleId))
    .filter(
      (entry) =>
        entry.requiredPermission === undefined ||
        [entry.requiredPermission].flat().some((permission) => can(permission)),
    )
    .filter((entry) => entry.companyPermission === undefined || inCompany(entry.companyPermission))
    .flatMap((entry): VisibleEntry[] => {
      const inProject = projectId !== undefined && projectId !== '';
      const linked = (to: string, id: string) => [
        { entry, to: to.replace('$projectId', encodeURIComponent(id)) },
      ];
      if (entry.scope === 'app') {
        return entry.projectTo && confirmedId
          ? linked(entry.projectTo, confirmedId)
          : [{ entry, to: entry.to }];
      }
      return inProject ? linked(entry.to, projectId) : [];
    });
  const replaced = new Set(visible.map(({ entry }) => entry.replaces));
  const shown = visible.filter(({ entry }) => !replaced.has(entry.id));
  const isTool = ({ entry }: VisibleEntry) => entry.scope === 'project' && entry.needsSection;
  const hasSection = shown.some((one) => one.entry.scope === 'project' && !isTool(one));
  return hasSection ? shown : shown.filter((one) => !isTool(one));
}
