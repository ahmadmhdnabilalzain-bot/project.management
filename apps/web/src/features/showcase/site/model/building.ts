/**
 * What stands on each floor today, from the programme's activities: the same figures as the Gantt
 * chart and the floor matrix, so the drawing of the building cannot contradict them.
 */
import { progressOf, type Activity } from './programme';

/** Bottom of the building first. `P1` is the podium. */
export const LEVELS = [
  'B1',
  'GF',
  'P1',
  'L1',
  'L2',
  'L3',
  'L4',
  'L5',
  'L6',
  'L7',
  'L8',
  'L9',
  'L10',
  'RF',
] as const;
export type Level = (typeof LEVELS)[number];

/** In the order the work follows on a floor. */
export const STAGES = [
  'notStarted',
  'frame',
  'blockwork',
  'windows',
  'services',
  'finishes',
] as const;
export type Stage = (typeof STAGES)[number];
export type Work = Exclude<Stage, 'notStarted'>;

const TRADES: Readonly<Record<Work, readonly string[]>> = {
  frame: ['concrete'],
  // Plaster and waterproofing follow on the wall that stands; neither says how much of it does.
  blockwork: ['masonry'],
  windows: ['facade'],
  services: ['plumbing', 'hvac', 'electrical', 'elv', 'fire', 'lifts'],
  finishes: ['ceilings', 'tiling', 'joinery', 'painting'],
};
const WORKS = Object.keys(TRADES) as Work[];

export interface FloorState {
  readonly level: Level;
  readonly stage: Stage;
  /** Share of each kind of work done on the floor, 0 to 1. */
  readonly done: Readonly<Record<Work, number>>;
  /** The floor's activities, in the programme's order. */
  readonly activities: readonly Activity[];
}

/**
 * A floor has reached the furthest stage that is at least half done. A frame under way counts from
 * its first pour: there is something to see.
 */
function stageOf(done: Readonly<Record<Work, number>>): Stage {
  const reached = [...WORKS].reverse().find((work) => done[work] >= 0.5);
  return reached ?? (done.frame > 0 ? 'frame' : 'notStarted');
}

export function floorStates(activities: readonly Activity[]): FloorState[] {
  return LEVELS.map((level) => {
    const own = activities.filter((a) => a.floor === level);
    const share = (work: Work) =>
      (progressOf(own.filter((a) => TRADES[work].includes(a.trade)))?.actual ?? 0) / 100;
    const done = {
      frame: share('frame'),
      blockwork: share('blockwork'),
      windows: share('windows'),
      services: share('services'),
      finishes: share('finishes'),
    };
    return { level, stage: stageOf(done), done, activities: own };
  });
}
