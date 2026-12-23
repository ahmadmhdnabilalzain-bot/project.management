/** A register's search, filters and sort live in the address, so that each view can be shared. */
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback } from 'react';

export type UrlState = Readonly<Record<string, string>>;

export function useUrlState(): [UrlState, (changes: Readonly<Record<string, string>>) => void] {
  const search: Readonly<Record<string, unknown>> = useSearch({ strict: false });
  const navigate = useNavigate();
  const state = Object.fromEntries(
    Object.entries(search).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
  /** An empty value takes its key out of the address. */
  const change = useCallback(
    (changes: Readonly<Record<string, string>>) => {
      void navigate({
        to: '.',
        replace: true,
        // Feature routes are attached at run time, so the router cannot type their search.
        search: (old: Record<string, unknown>) =>
          Object.fromEntries(
            Object.entries({ ...old, ...changes }).filter(([, value]) => value !== ''),
          ),
      });
    },
    [navigate],
  );
  return [state, change];
}
