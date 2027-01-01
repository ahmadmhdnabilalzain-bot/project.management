import { useCallback, useRef } from 'react';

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
