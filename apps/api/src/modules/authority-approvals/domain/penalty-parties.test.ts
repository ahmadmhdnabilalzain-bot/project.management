import { describe, expect, it } from 'vitest';
import { amountParties, type ProjectParty } from './penalty-parties.js';

const party = (
  organisationId: string,
  partyType: ProjectParty['partyType'],
  hasLogin = true,
): ProjectParty => ({ organisationId, partyType, hasLogin });

const PROJECT = [
  party('client', 'developer'),
  party('pmc', 'pmc'),
  party('qs', 'cost_consultant'),
  party('consultant', 'lead_consultant'),
  party('supervision', 'supervision_consultant'),
  party('host', 'main_contractor'),
  party('otherMain', 'main_contractor'),
  party('enabling', 'enabling_contractor'),
  party('sub', 'domestic_subcontractor', false),
];

describe('the parties a fine amount is granted to', () => {
  it('names the client, the host and the penalised company, and no other', () => {
    expect(amountParties(PROJECT, 'host', ['enabling'])).toEqual(['client', 'host', 'enabling']);
  });

  it('leaves out a penalised company that has no login', () => {
    expect(amountParties(PROJECT, 'host', ['sub'])).toEqual(['client', 'host']);
  });

  it.each(['consultant', 'supervision', 'pmc', 'qs'])(
    'never names %s, not even when penalised',
    (penalised) => {
      expect(amountParties(PROJECT, 'host', [penalised])).toEqual(['client', 'host']);
    },
  );

  it('bars a company that also sits as a consultant', () => {
    const both = [...PROJECT, party('host', 'supervision_consultant')];
    expect(amountParties(both, 'host', [])).toEqual(['client']);
  });
});
