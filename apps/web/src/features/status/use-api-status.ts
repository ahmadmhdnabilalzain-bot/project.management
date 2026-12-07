import { livenessRoute, readinessRoute } from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { useApiClient } from '../../api/api-client-context';

export const apiStatusQueryKey = ['api-status'] as const;

/** Liveness and readiness in one query, so the page has a single loading/error state. */
export function useApiStatus() {
  const client = useApiClient();
  return useQuery({
    queryKey: apiStatusQueryKey,
    queryFn: async ({ signal }) => {
      const [liveness, readiness] = await Promise.all([
        client.call(livenessRoute, { signal }),
        client.call(readinessRoute, { signal }),
      ]);
      return { liveness: liveness.data, readiness: readiness.data };
    },
    retry: false, // A status page should report a failure now, not after hidden retries.
  });
}
