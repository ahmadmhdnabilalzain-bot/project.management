import { describe, expect, it } from 'vitest';
import {
  contactNameFor,
  ncrCostFor,
  permitClock,
  permitsToday,
  pourState,
  tallySnags,
  isNcrOverdue,
} from './model.js';
import type { ContractParties, NcrCost, Permit, Pour, Snag } from './types.js';

const contracts: ContractParties[] = [
  { id: 'con-a', parties: ['main-contractor', 'subcontractor'] },
];
const costs: NcrCost[] = [
  {
    id: 'ncrc-1',
    ncr: 'ncr-1',
    contract: 'con-a',
    backcharge_decision: 'estimated',
    estimated_cost_aed: 500,
  },
];

const permit = (changes: Partial<Permit>): Permit => ({
  id: 'p',
  ref: 'PTW',
  type: 'lifting',
  title: 't',
  title_ar: 't',
  floor: 'L1',
  zone: 'z',
  zone_ar: 'z',
  company: 'c',
  requested_by: 'u',
  issued_by: 'u',
  status: 'active',
  start_day: 0,
  start_time: '07:00',
  valid_hours: 10,
  hazards: [],
  controls: [],
  team: [],
  note: null,
  note_ar: null,
  ...changes,
});

describe('who reads the cost of an NCR', () => {
  it('shows_it_to_the_two_companies_of_the_contract', () => {
    for (const viewer of ['main-contractor', 'subcontractor']) {
      expect(ncrCostFor({ id: 'ncr-1' }, costs, contracts, viewer)?.estimated_cost_aed).toBe(500);
    }
  });

  it('shows_it_to_nobody_else_neither_client_nor_consultant', () => {
    for (const viewer of ['developer', 'supervision-consultant', 'other-contractor', '']) {
      expect(ncrCostFor({ id: 'ncr-1' }, costs, contracts, viewer)).toBeNull();
    }
  });

  it('shows_nothing_when_the_contract_is_unknown', () => {
    expect(ncrCostFor({ id: 'ncr-1' }, costs, [], 'main-contractor')).toBeNull();
  });
});

describe('who reads the name of an emergency contact', () => {
  const entry = {
    id: 'ee',
    emergency_kind: 'fire',
    call_order: 1,
    entry_kind: 'named_contact' as const,
    employer: 'main-contractor',
    contact_name: 'A Name',
  };

  it('is_the_company_that_employs_them_and_nobody_else', () => {
    expect(contactNameFor(entry, 'main-contractor')).toBe('A Name');
    expect(contactNameFor(entry, 'developer')).toBeNull();
    expect(contactNameFor(entry, 'supervision-consultant')).toBeNull();
  });
});

describe('the clock of a permit', () => {
  it('counts_down_to_the_end_of_its_validity', () => {
    expect(permitClock(permit({}), 8 * 60)).toEqual({ state: 'running', minutes: 9 * 60 });
    expect(permitClock(permit({}), 6 * 60)).toEqual({ state: 'not_started', minutes: 60 });
    expect(permitClock(permit({}), 18 * 60)).toEqual({ state: 'ended' });
  });

  it('carries_a_week_long_permit_over_days', () => {
    const excavation = permit({ start_day: -3, valid_hours: 168 });
    expect(permitClock(excavation, 7 * 60)).toEqual({ state: 'running', minutes: 96 * 60 });
  });

  it('lists_today_what_is_in_force_suspended_or_asked_for_today', () => {
    const today = permitsToday([
      permit({ id: 'closed', status: 'closed' }),
      permit({ id: 'tomorrow', status: 'requested', start_day: 1 }),
      permit({ id: 'asked', status: 'requested' }),
      permit({ id: 'stopped', status: 'suspended', valid_hours: 5 }),
    ]);
    expect(today.map((entry) => entry.id)).toEqual(['stopped', 'asked']);
  });
});

describe('cube results and snags', () => {
  it('calls_a_pour_below_when_any_cube_is_below_the_required_strength', () => {
    const pour = { required_mpa: 50, results_28: [51, 49.9, 52] } as unknown as Pour;
    expect(pourState(pour)).toBe('below');
    expect(pourState({ ...pour, results_28: [] })).toBe('awaiting');
    expect(pourState({ ...pour, results_28: [50, 51, 52] })).toBe('met');
  });

  it('tallies_snags_by_floor_and_by_trade', () => {
    const snags = [
      { floor: 'L2', trade: 'duct', status: 'open' },
      { floor: 'L2', trade: 'duct', status: 'verified' },
      { floor: 'L3', trade: 'duct', status: 'accepted' },
    ] as unknown as Snag[];
    expect(tallySnags(snags, 'floor')[0]).toEqual({
      key: 'L2',
      total: 2,
      unfixed: 1,
      checking: 1,
      accepted: 0,
    });
    expect(tallySnags(snags, 'trade')).toHaveLength(1);
  });
});

describe('a late non-conformity', () => {
  it('is_one_past_its_date_whose_correction_is_not_reported_done', () => {
    expect(isNcrOverdue({ status: 'issued', due_day: -1 })).toBe(true);
    expect(isNcrOverdue({ status: 'issued', due_day: 0 })).toBe(false);
    expect(isNcrOverdue({ status: 'rectified', due_day: -9 })).toBe(false);
    expect(isNcrOverdue({ status: 'closed', due_day: -9 })).toBe(false);
  });
});
