import type { ProductModuleId } from '@pm/contracts';
import { useMatches } from '@tanstack/react-router';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { ModuleOffPage } from '../routes/module-off-page';

/** Ids are plain strings: an API newer than this page may name a module the page does not know. */
const DisabledModulesContext = createContext<ReadonlySet<string> | null>(null);

export function DisabledModulesProvider({
  disabled,
  children,
}: {
  readonly disabled: readonly string[];
  readonly children: ReactNode;
}) {
  const set = useMemo(() => new Set(disabled), [disabled]);
  return <DisabledModulesContext.Provider value={set}>{children}</DisabledModulesContext.Provider>;
}

/** Whether this installation has the module switched on. */
export function useIsModuleEnabled(): (moduleId: ProductModuleId) => boolean {
  const disabled = useContext(DisabledModulesContext);
  if (disabled === null) throw new Error('useIsModuleEnabled needs a DisabledModulesProvider.');
  return (moduleId) => !disabled.has(moduleId);
}

/** The page of the matched route, or an explanation when its module is switched off. */
export function ModuleRouteGuard({ children }: { readonly children: ReactNode }) {
  const isEnabled = useIsModuleEnabled();
  const isOff = useMatches({
    select: (matches) =>
      matches.some(({ staticData }) => staticData.moduleId && !isEnabled(staticData.moduleId)),
  });
  return isOff ? <ModuleOffPage /> : children;
}
