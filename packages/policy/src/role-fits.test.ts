import { describe, expect, it } from 'vitest';
import { roleFitsParty } from './role-fits.js';

describe('a role fits a company', () => {
  it('when the role belongs to its class of party', () => {
    expect(roleFitsParty('project_manager', { partyClass: 'contractor', isHost: false })).toBe(
      true,
    );
    expect(roleFitsParty('timekeeper_hr', { partyClass: 'contractor', isHost: false })).toBe(true);
  });

  it('not when the role belongs to another class', () => {
    expect(roleFitsParty('project_manager', { partyClass: 'consultant', isHost: true })).toBe(
      false,
    );
    expect(roleFitsParty('project_manager', { partyClass: 'developer', isHost: true })).toBe(false);
  });
});
