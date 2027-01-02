import type { SpecSectionProgress } from '@pm/contracts';
import type { SectionTally } from '../../submittals/submittal.repository.js';
import type { SubmittalState } from '../../submittals/domain/submittal-state.js';

export const progressOf = (state: SubmittalState | undefined): SpecSectionProgress => {
  if (state === undefined) return 'not_submitted';
  return state === 'submitted' ? 'in_review' : state;
};

export interface SectionCounts {
  submittalCount: number;
  relatedCount: number;
  /** The newest specification submittal. */
  latest: { readonly id: string; readonly at: string } | undefined;
}

const isNewer = (one: SectionTally, than: SectionCounts['latest']) =>
  than === undefined ||
  one.newestAt > than.at ||
  (one.newestAt === than.at && one.newestId > than.id);

/** By section, from the tallies one caller may read. */
export function sectionCounts(tallies: readonly SectionTally[]): Map<string, SectionCounts> {
  const counts = new Map<string, SectionCounts>();
  for (const tally of tallies) {
    const own = counts.get(tally.specSectionId) ?? {
      submittalCount: 0,
      relatedCount: 0,
      latest: undefined,
    };
    if (tally.kind === 'specification') {
      own.submittalCount += tally.count;
      if (isNewer(tally, own.latest)) own.latest = { id: tally.newestId, at: tally.newestAt };
    } else {
      own.relatedCount += tally.count;
    }
    counts.set(tally.specSectionId, own);
  }
  return counts;
}
