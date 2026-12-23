import { describe, expect, it } from 'vitest';
import { floorStates, LEVELS } from './building';
import type { Activity } from './programme';

const activity = (floor: string, trade: string, progress: number, share = 1): Activity =>
  ({
    id: `${floor}-${trade}-${progress}`,
    floor,
    trade,
    progress_pct: progress,
    share,
    planned: 1,
  }) as Activity;

const stageAt = (level: string, activities: readonly Activity[]) =>
  floorStates(activities).find((f) => f.level === level)?.stage;

describe('what stands on a floor', () => {
  it('is_every_floor_of_the_building_from_the_basement_to_the_roof', () => {
    expect(floorStates([]).map((f) => f.level)).toEqual([...LEVELS]);
    expect(floorStates([]).every((f) => f.stage === 'notStarted')).toBe(true);
  });

  it('shows_a_frame_from_its_first_work', () => {
    expect(stageAt('L1', [activity('L1', 'concrete', 5)])).toBe('frame');
  });

  it('moves_on_to_a_stage_only_when_half_of_it_is_done', () => {
    const frame = activity('L2', 'concrete', 100);
    expect(stageAt('L2', [frame, activity('L2', 'masonry', 49)])).toBe('frame');
    expect(stageAt('L2', [frame, activity('L2', 'masonry', 50)])).toBe('blockwork');
  });

  it('takes_the_furthest_stage_reached', () => {
    const work = ['concrete', 'masonry', 'facade', 'electrical'].map((trade) =>
      activity('L3', trade, 100),
    );
    expect(stageAt('L3', work)).toBe('services');
    expect(stageAt('L3', work.slice(0, 3))).toBe('windows');
    expect(stageAt('L3', [...work, activity('L3', 'ceilings', 60)])).toBe('finishes');
  });

  it('weighs_the_activities_of_a_kind_of_work_by_their_share_of_the_project', () => {
    const work = [activity('L4', 'electrical', 100, 1), activity('L4', 'hvac', 0, 3)];
    const floor = floorStates(work).find((f) => f.level === 'L4');
    expect(floor?.done.services).toBeCloseTo(0.25);
    expect(floor?.activities).toHaveLength(2);
  });

  it('leaves_out_work_of_the_whole_building', () => {
    expect(
      floorStates([activity('ALL', 'facade', 100)]).every((f) => f.activities.length === 0),
    ).toBe(true);
  });
});
