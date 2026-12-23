import { ApiError } from './errors';

/** However long a server stays down, it is still asked this often. */
const LONGEST_MS = 5 * 60_000;

interface PolledState {
  readonly status: 'pending' | 'error' | 'success';
  readonly error: unknown;
  readonly errorUpdateCount: number;
}

/**
 * The `refetchInterval` of a page that asks by itself (ADR-0015 D3, the polling fallback): every
 * `everyMs` while it is answered, half as often after each failure in a row, and never again after
 * "you may not".
 */
export function pollEvery(everyMs: number) {
  // How many failures each query had seen when it was last answered.
  const answeredAt = new WeakMap<object, number>();
  return (query: { readonly state: PolledState }): number | false => {
    const { status, error, errorUpdateCount } = query.state;
    if (error instanceof ApiError && error.status === 403) return false;
    if (status === 'success') answeredAt.set(query, errorUpdateCount);
    const failures = errorUpdateCount - (answeredAt.get(query) ?? 0);
    return Math.min(everyMs * 2 ** failures, LONGEST_MS);
  };
}
