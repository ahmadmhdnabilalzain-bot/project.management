import { useCallback, useMemo, useRef } from 'react';

/**
 * One idempotency key per operation the person asks for (conventions section 4.1): asking again for
 * the same thing, after a timeout say, sends the same key, so the server does it once. A changed
 * record or changed input is a new operation and gets a new key.
 */
export function useOperationKey(): (operation: readonly unknown[]) => string {
  const last = useRef<{ readonly of: string; readonly key: string }>(undefined);
  return useCallback((operation) => {
    const of = JSON.stringify(operation);
    if (last.current?.of !== of) last.current = { of, key: crypto.randomUUID() };
    return last.current.key;
  }, []);
}

/**
 * Keys for an act that takes several requests. Each request keeps its key while the act is asked
 * again, so that a retry after a part of it failed repeats the parts that were done instead of
 * asking for them anew. `forget` is for when the act has gone through.
 */
export function useOperationKeys(): {
  readonly keyFor: (operation: readonly unknown[]) => string;
  readonly forget: () => void;
} {
  const kept = useRef(new Map<string, string>());
  return useMemo(
    () => ({
      keyFor: (operation) => {
        const of = JSON.stringify(operation);
        const key = kept.current.get(of) ?? crypto.randomUUID();
        kept.current.set(of, key);
        return key;
      },
      forget: () => {
        kept.current.clear();
      },
    }),
    [],
  );
}
