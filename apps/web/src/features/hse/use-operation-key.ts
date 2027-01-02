import { useCallback, useRef } from 'react';

/**
 * One key per thing the person asks for: asking again after a lost answer sends the same key, so
 * the server does it once.
 */
export function useOperationKey(): (operation: unknown) => string {
  const last = useRef<{ readonly of: string; readonly key: string }>(undefined);
  return useCallback((operation) => {
    const of = JSON.stringify(operation);
    if (last.current?.of !== of) last.current = { of, key: crypto.randomUUID() };
    return last.current.key;
  }, []);
}
