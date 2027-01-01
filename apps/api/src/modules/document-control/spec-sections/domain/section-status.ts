import type { SpecSectionProgress } from '@pm/contracts';
import type { Submittal } from '../../submittals/submittal.model.js';
import type { SubmittalState } from '../../submittals/domain/submittal-state.js';

export const progressOf = (state: SubmittalState | undefined): SpecSectionProgress => {
  if (state === undefined) return 'not_submitted';
  return state === 'submitted' ? 'in_review' : state;
};

export interface SectionCounts {
  submittalCount: number;
  relatedCount: number;
  /** The newest specification submittal. */
  latest: Submittal | undefined;
}

/** By section, from the submittals one caller may read, given newest first. */
export function sectionCounts(newestFirst: readonly Submittal[]): Map<string, SectionCounts> {
  const counts = new Map<string, SectionCounts>();
  for (const submittal of newestFirst) {
    const { specSectionId, kind } = submittal;
    if (specSectionId === null) continue;
    const own = counts.get(specSectionId) ?? {
      submittalCount: 0,
      relatedCount: 0,
      latest: undefined,
    };
    if (kind === 'specification') {
      own.submittalCount += 1;
      own.latest ??= submittal;
    } else {
      own.relatedCount += 1;
    }
    counts.set(specSectionId, own);
  }
  return counts;
}
