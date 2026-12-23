import { QueryClient, type QueryClientConfig } from '@tanstack/react-query';
import { API_CLIENT_ERROR, ApiError } from './errors';

const MAX_RETRIES = 2;

/** Only a failure that can pass by itself is worth asking again: not "no", not "not found". */
export function isTransient(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.code === API_CLIENT_ERROR.network || error.code === API_CLIENT_ERROR.timeout) {
    return true;
  }
  return error.status !== undefined && error.status >= 500;
}

export function createQueryClient(config: QueryClientConfig = {}): QueryClient {
  return new QueryClient({
    ...config,
    defaultOptions: {
      ...config.defaultOptions,
      queries: {
        retry: (failures, error) => failures < MAX_RETRIES && isTransient(error),
        // A network that comes back is not the person: it would keep an unattended page signed
        // in. Only what has nothing to show yet is asked again.
        refetchOnReconnect: (query) => query.state.data === undefined,
        ...config.defaultOptions?.queries,
      },
    },
  });
}
