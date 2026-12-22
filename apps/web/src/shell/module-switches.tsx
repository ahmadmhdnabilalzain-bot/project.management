import { disabledModulesRoute, type ProductModuleId } from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { useMatches } from '@tanstack/react-router';
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useApiClient } from '../api/api-client-context';
import { ErrorState, Skeleton } from '../components/ui';
import { describeError, logger } from '../observability/logger';
import { ModuleOffPage } from '../routes/module-off-page';

export const disabledModulesQueryKey = ['disabled-modules'] as const;

/** The server caches its answer for this long too. A change needs a restart of the installation. */
const FRESH_FOR_MS = 60_000;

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

/**
 * Renders the application only once it knows which modules are off. A failed request is an error
 * screen with a retry, never "everything is on".
 */
export function ModuleSwitchGate({ children }: { readonly children: ReactNode }) {
  const client = useApiClient();
  const { t } = useTranslation('common');
  const { data, error, refetch } = useQuery({
    queryKey: disabledModulesQueryKey,
    queryFn: async ({ signal }) => (await client.call(disabledModulesRoute, { signal })).data,
    staleTime: FRESH_FOR_MS,
  });

  useEffect(() => {
    if (error) logger.error('Could not load the module switches.', describeError(error));
  }, [error]);

  // A failed background refresh keeps the last answer.
  if (data) {
    return <DisabledModulesProvider disabled={data.disabled}>{children}</DisabledModulesProvider>;
  }
  return (
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-lg p-8">
      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} headingLevel={1} />
      ) : (
        <div role="status">
          <span className="sr-only">{t('loading')}</span>
          <Skeleton className="h-32 w-full" />
        </div>
      )}
    </main>
  );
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
