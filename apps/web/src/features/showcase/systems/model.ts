/** Where each system stands: its state, the next date and who has to act. No screen here. */
import { compareOffer, type Comparison } from '@pm/spec-compare';
import type { Side } from '../party';
import {
  offerOf,
  specificationOf,
  type Revision,
  type SpecifiedSystem,
  type Submission,
} from './data';

/** One submission of one revision: a turn of the review. */
export interface Round {
  readonly key: string;
  readonly submission: Submission;
  readonly revision: Revision;
}

/** Every revision of every submittal of the system, oldest first. */
export function roundsOf(system: SpecifiedSystem): readonly Round[] {
  return system.submissions
    .flatMap((submission) =>
      submission.revisions.map((revision) => ({
        key: `${submission.number}.${String(revision.revision)}`,
        submission,
        revision,
      })),
    )
    .sort((a, b) => a.revision.submitted_day - b.revision.submitted_day);
}

/** The round before `index` of the same submittal. Another number is another product. */
export function earlierOf(rounds: readonly Round[], index: number): Round | undefined {
  const number = rounds[index]?.submission.number;
  return rounds.slice(0, index).findLast((round) => round.submission.number === number);
}

export const comparisonOf = (system: SpecifiedSystem, revision: Revision): Comparison =>
  compareOffer(specificationOf(system), offerOf(revision));

export type State =
  | 'not_submitted'
  | 'in_review'
  | 'incomplete'
  | 'revise'
  | 'rejected'
  | 'with_developer'
  | 'approved_comments'
  | 'approved';

export type Actor = 'consultant' | 'contractor' | 'developer' | 'none';

export interface Standing {
  readonly state: State;
  readonly actor: Actor;
  /** Days from today to the next date; negative when it has passed. */
  readonly dueDay: number | undefined;
  readonly dueDate: string | undefined;
  readonly lateDays: number;
  readonly round: Round | undefined;
  readonly comparison: Comparison | undefined;
}

const STATES: Record<Revision['status'], State> = {
  submitted: 'in_review',
  in_review: 'in_review',
  returned_incomplete: 'incomplete',
  review_c: 'revise',
  review_d: 'rejected',
  developer_approval: 'with_developer',
  review_b: 'approved_comments',
  review_a: 'approved',
  closed_approved: 'approved',
};

const ACTORS: Record<State, Actor> = {
  not_submitted: 'contractor',
  in_review: 'consultant',
  incomplete: 'contractor',
  revise: 'contractor',
  rejected: 'contractor',
  with_developer: 'developer',
  approved_comments: 'contractor',
  approved: 'none',
};

function nextDate(
  state: State,
  system: SpecifiedSystem,
  revision: Revision | undefined,
): { day: number | null | undefined; date: string | undefined } {
  if (state === 'not_submitted') {
    return { day: system.needed_by_day, date: system.needed_by_date };
  }
  if (state === 'in_review') {
    return { day: revision?.review_due_day, date: revision?.review_due_date };
  }
  if (state === 'revise' || state === 'rejected') {
    return { day: revision?.resubmission_due_day, date: revision?.resubmission_due_date };
  }
  return { day: undefined, date: undefined };
}

export function standingOf(system: SpecifiedSystem): Standing {
  const round = roundsOf(system).at(-1);
  const state = round ? STATES[round.revision.status] : 'not_submitted';
  const next = nextDate(state, system, round?.revision);
  const dueDay = next.day ?? undefined;
  return {
    state,
    actor: ACTORS[state],
    dueDay,
    dueDate: next.date,
    lateDays: dueDay !== undefined && dueDay < 0 ? -dueDay : 0,
    round,
    comparison: round && comparisonOf(system, round.revision),
  };
}

export const SIDE_ACTOR: Record<Side, Actor | undefined> = {
  client: 'developer',
  consultant: 'consultant',
  contractor: 'contractor',
  other: undefined,
};

/** What waits for the viewer first, then what is latest, then by section number. */
export function byWhatWaits(
  side: Side,
): (a: { standing: Standing; system: SpecifiedSystem }, b: typeof a) => number {
  const mine = SIDE_ACTOR[side];
  return (a, b) =>
    Number(b.standing.actor === mine) - Number(a.standing.actor === mine) ||
    b.standing.lateDays - a.standing.lateDays ||
    a.system.section.localeCompare(b.system.section);
}
