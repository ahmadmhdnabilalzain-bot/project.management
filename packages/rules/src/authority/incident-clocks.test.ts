import { describe, expect, it } from 'vitest';
import { createRuleRegistry } from '../registry.js';
import { incidentClocks, type IncidentFacts } from './incident-clocks.js';
import { AUTHORITY_CANDIDATE_PACKS } from './packs/index.js';

const registry = createRuleRegistry({
  packs: [...AUTHORITY_CANDIDATE_PACKS],
  context: 'non_production',
});
const clocks = (facts: Partial<IncidentFacts>) =>
  incidentClocks(registry, {
    classes: ['lost_time'],
    dangerousOccurrence: false,
    emirate: 'dubai',
    authorityArea: null,
    at: '2027-01-01',
    ...facts,
  });
const keys = (facts: Partial<IncidentFacts>) => clocks(facts).map((clock) => clock.ruleKey);

describe('the time limits an incident starts', () => {
  it('names the federal notice everywhere, with its source', () => {
    const [federalClock, ...others] = clocks({});
    expect(others).toEqual([]);
    expect(federalClock?.ruleKey).toBe('authority.clock.fed_work_injury');
    expect(federalClock?.source.title).not.toBe('');
    expect(federalClock?.source.url).toMatch(/^https?:|\//);
    expect(federalClock?.entry.deadlines).toMatchObject([{ amount: 48, unit: 'hours' }]);
  });

  it('adds the authority of the area only', () => {
    expect(keys({ authorityArea: 'dda' })).toEqual(
      expect.arrayContaining([
        'authority.clock.fed_work_injury',
        'authority.clock.dxb_dda_accident',
      ]),
    );
    expect(keys({ authorityArea: 'dda' })).not.toContain('authority.clock.dxb_dm_accident');
    expect(keys({ authorityArea: 'dubai_municipality' })).toContain(
      'authority.clock.dxb_dm_accident',
    );
  });

  it('keeps one emirate’s limits out of another', () => {
    expect(keys({ emirate: 'sharjah' })).toContain('authority.clock.shj_injury_notice');
    expect(keys({ emirate: 'sharjah' }).join()).not.toMatch(/dxb_|auh_/);
  });

  it('names the death notice for a fatality and for no lighter class', () => {
    expect(keys({ emirate: 'sharjah', classes: ['fatality'] })).toContain(
      'authority.clock.shj_fatality_notice',
    );
    expect(keys({ emirate: 'sharjah' })).not.toContain('authority.clock.shj_fatality_notice');
  });

  it('starts nothing for first aid or a near miss', () => {
    expect(keys({ classes: ['first_aid', 'near_miss'] })).toEqual([]);
  });

  it('starts the dangerous occurrence limits even when nobody was hurt badly', () => {
    expect(
      keys({ emirate: 'sharjah', classes: ['first_aid'], dangerousOccurrence: true }),
    ).toContain('authority.clock.shj_dangerous_occurrence_notice');
  });
});
