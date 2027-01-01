import { useEffect, useMemo, useState } from 'react';
import { logger } from '../../observability/logger';
import type { NavEntry } from '../../shell/nav-registry';
import { useShownProject } from '../../shell/projects';

type Make = (partyType: string) => readonly NavEntry[];
const NONE: readonly NavEntry[] = [];

/** The menu entries of the areas, loaded after the first screen, so that it stays small. */
export function useShowcaseEntries(): readonly NavEntry[] {
  const partyType = useShownProject()?.partyType;
  const [make, setMake] = useState<{ readonly entries: Make } | null>(null);
  useEffect(() => {
    let isCurrent = true;
    import('./nav-entries')
      .then((module) => {
        if (isCurrent) setMake({ entries: module.navEntriesFor });
      })
      .catch((error: unknown) => {
        logger.warn('The showcase menu could not be loaded.', {
          operation: 'useShowcaseEntries',
          errorName: error instanceof Error ? error.name : 'unknown',
        });
      });
    return () => {
      isCurrent = false;
    };
  }, []);
  return useMemo(() => (partyType && make ? make.entries(partyType) : NONE), [partyType, make]);
}
