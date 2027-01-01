import { describe, expect, it } from 'vitest';
import { seesEveryIncident } from './incident.visibility.js';

describe('who reads every incident of a project', () => {
  it.each(['developer', 'pmc', 'lead_consultant', 'main_contractor'] as const)(
    'is the %s',
    (partyTypeId) => {
      expect(seesEveryIncident({ partyTypeId })).toBe(true);
    },
  );

  it.each(['enabling_contractor', 'nominated_subcontractor', 'supplier', undefined] as const)(
    'is not a %s, which reads the ones that involve it',
    (partyTypeId) => {
      expect(seesEveryIncident({ partyTypeId })).toBe(false);
    },
  );
});
