import { useMatches } from '@tanstack/react-router';

/** The system status page is how a person finds out what is wrong: it never waits for a gate. */
export function useIsStatusPage(): boolean {
  return useMatches({
    select: (matches) => matches.some(({ staticData }) => staticData.moduleId === 'health'),
  });
}
