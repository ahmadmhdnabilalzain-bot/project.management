import { disabledModulesRoute } from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link, useMatches } from '@tanstack/react-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ApiClient } from '../api/client';
import { useApiClient } from '../api/api-client-context';
import { ErrorState, Skeleton } from '../components/ui';
import { describeError, logger } from '../observability/logger';
import { MAIN_CONTENT_ID } from './app-shell';
import { BareFrame } from './bare-frame';
import { DisabledModulesProvider } from './module-switches';

export const disabledModulesQueryKey = ['disabled-modules'] as const;

/** The server caches its answer for this long too. A change needs a restart of the installation. */
const FRESH_FOR_MS = 60_000;

// Nothing renders until this answers, so it gives up sooner than an ordinary call: two attempts
// and the pause between them stay under 8 seconds.
const ATTEMPT_TIMEOUT_MS = 3_000;
const RETRY_DELAY_MS = 500;

async function loadDisabledModules(client: ApiClient, signal: AbortSignal) {
  const deadline = new AbortController();
  const timer = setTimeout(() => {
    deadline.abort();
  }, ATTEMPT_TIMEOUT_MS);
  try {
    const options = { signal: AbortSignal.any([signal, deadline.signal]) };
    return (await client.call(disabledModulesRoute, options)).data;
  } finally {
    clearTimeout(timer);
  }
}

function useDisabledModulesQuery() {
  const client = useApiClient();
  return useQuery({
    queryKey: disabledModulesQueryKey,
    queryFn: ({ signal }) => loadDisabledModules(client, signal),
    staleTime: FRESH_FOR_MS,
    retry: 1,
    retryDelay: RETRY_DELAY_MS,
    // "Offline" must end in an error with a retry, not in a query that waits for the network.
    networkMode: 'always',
  });
}

/**
 * Renders the application only once it knows which modules are off. A failed request is an error
 * screen with a retry, never "everything is on". The system status page does not wait: it is how
 * a user finds out what is wrong.
 */
export function ModuleSwitchGate({
  children,
  statusPage,
}: {
  readonly children: ReactNode;
  readonly statusPage: ReactNode;
}) {
  const { t } = useTranslation(['common', 'shell']);
  const { data, error, isFetching, refetch } = useDisabledModulesQuery();
  const isStatusPage = useMatches({
    select: (matches) => matches.some(({ staticData }) => staticData.moduleId === 'health'),
  });
  // A retry clears the query's error. Keeping it keeps the screen, and the focus on its button.
  const [failure, setFailure] = useState<Error | null>(null);
  if (error && error !== failure) setFailure(error);
  const hasRetried = useRef(false);

  useEffect(() => {
    if (error) logger.error('Could not load the module switches.', describeError(error));
  }, [error]);

  useEffect(() => {
    // The button that had the focus is gone with the error screen.
    if (data && hasRetried.current) document.getElementById(MAIN_CONTENT_ID)?.focus();
  }, [data]);

  // A failed background refresh keeps the last answer.
  if (data) {
    return <DisabledModulesProvider disabled={data.disabled}>{children}</DisabledModulesProvider>;
  }
  if (isStatusPage) return <BareFrame>{statusPage}</BareFrame>;
  return (
    <BareFrame>
      {failure ? (
        <ErrorState
          error={failure}
          onRetry={() => {
            hasRetried.current = true;
            void refetch();
          }}
          headingLevel={1}
          className="max-w-lg"
        >
          <Link to="/status" className="underline">
            {t('shell:nav.status')}
          </Link>
          {isFetching && <p role="status">{t('common:loading')}</p>}
        </ErrorState>
      ) : (
        <div role="status">
          <span className="sr-only">{t('common:loading')}</span>
          <Skeleton className="h-32 w-full" />
        </div>
      )}
    </BareFrame>
  );
}
