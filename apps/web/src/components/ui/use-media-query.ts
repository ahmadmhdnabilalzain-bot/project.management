import { useCallback, useSyncExternalStore } from 'react';

/** Narrower than the `md` breakpoint: lists are shown in place of wide tables. */
export const PHONE_QUERY = '(max-width: 767px)';

/** Follows a media query. False where `matchMedia` does not exist (tests, old engines). */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window.matchMedia !== 'function') return () => undefined;
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => {
        list.removeEventListener('change', onChange);
      };
    },
    [query],
  );
  const matches = () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  return useSyncExternalStore(subscribe, matches);
}
