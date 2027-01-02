import { describe, expect, it } from 'vitest';
import { mayLift, seesWhole } from './parties.js';

const viewer = (partyTypeId: string, orgId = 'viewer') => ({ orgId, partyTypeId });
const active = (partyType: string) => [{ partyType, status: 'active' }];

describe('who reads the whole of a permit', () => {
  it.each(['developer', 'pmc', 'lead_consultant', 'supervision_consultant'])(
    '%s reads all of it',
    (type) => {
      expect(seesWhole(viewer(type), 'holder')).toBe(true);
    },
  );

  it.each(['main_contractor', 'enabling_contractor', 'testing_lab', 'authority'])(
    '%s reads only what safety needs, unless it holds the permit',
    (type) => {
      expect(seesWhole(viewer(type), 'holder')).toBe(false);
      expect(seesWhole(viewer(type, 'holder'), 'holder')).toBe(true);
    },
  );
});

describe('who lifts a stop', () => {
  it('the company that stopped the work', () => {
    expect(mayLift(viewer('main_contractor'), 'viewer', active('main_contractor'))).toBe(true);
    expect(mayLift(viewer('lead_consultant'), 'viewer', active('lead_consultant'))).toBe(true);
  });

  it('a consultant, for a contractor’s stop', () => {
    expect(mayLift(viewer('lead_consultant'), 'other', active('main_contractor'))).toBe(true);
  });

  it.each(['lead_consultant', 'developer'])('never a contractor, for the stop of a %s', (type) => {
    expect(mayLift(viewer('main_contractor'), 'other', active(type))).toBe(false);
  });

  it('not one consultant for another, nor the client side for anyone', () => {
    expect(mayLift(viewer('lead_consultant'), 'other', active('mep_consultant'))).toBe(false);
    expect(mayLift(viewer('developer'), 'other', active('main_contractor'))).toBe(false);
  });

  it('a consultant, once the company that stopped is suspended or gone', () => {
    for (const status of ['suspended', 'removed']) {
      const gone = [{ partyType: 'mep_consultant', status }];
      expect(mayLift(viewer('lead_consultant'), 'other', gone)).toBe(true);
      expect(mayLift(viewer('main_contractor'), 'other', gone)).toBe(false);
    }
  });
});
