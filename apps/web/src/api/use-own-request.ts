import { useRef } from 'react';

interface Answered {
  readonly data: unknown;
  readonly errorUpdateCount: number;
}

/**
 * Which calls of a list are the person's own, because only those may keep their session alive: the
 * first one, and each they ask for with a button. Everything the page asks by itself afterwards,
 * after a failure as well, is a background call.
 */
export function usePersonsOwnRequest() {
  const asked = useRef(false);
  return {
    ask<T>(request: () => T): T {
      asked.current = true;
      return request();
    },
    isBackground(state: Answered | undefined): boolean {
      const own = asked.current;
      asked.current = false;
      return (
        !own && state !== undefined && (state.data !== undefined || state.errorUpdateCount > 0)
      );
    },
  };
}
