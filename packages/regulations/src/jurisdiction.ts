/** How the rules of an entry stand to a project. */
import type { EmirateCode } from '@pm/rules';
import type { CorpusEntry } from './corpus.js';

export interface EmirateStanding {
  /** The entry is of an emirate that is known not to be the project's. */
  readonly otherEmirate: boolean;
  /** The entry is of an emirate, and no one has recorded which one the project is in. */
  readonly emirateNotRecorded: boolean;
}

export function standingOf(
  jurisdiction: CorpusEntry['jurisdiction'],
  projectEmirate: EmirateCode | null,
): EmirateStanding {
  const local = jurisdiction !== 'federal';
  return {
    otherEmirate: local && projectEmirate !== null && jurisdiction !== projectEmirate,
    emirateNotRecorded: local && projectEmirate === null,
  };
}
