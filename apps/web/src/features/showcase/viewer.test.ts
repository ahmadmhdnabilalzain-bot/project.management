import { describe, expect, it } from 'vitest';
import { viewerFor } from './viewer';

describe('who is looking', () => {
  it.each([
    ['developer', 'client'],
    ['pmc', 'client'],
    ['cost_consultant', 'client'],
    ['lead_consultant', 'consultant'],
    ['supervision_consultant', 'consultant'],
    ['main_contractor', 'contractor'],
    ['domestic_subcontractor', 'other'],
  ])('puts_a_%s_on_the_%s_side', (partyType, side) => {
    expect(viewerFor(partyType, undefined)?.side).toBe(side);
  });

  it('takes_the_company_of_the_example_data_with_that_name', () => {
    expect(viewerFor('main_contractor', 'Palmcool Building Services LLC')?.companyId).toBe(
      'mep-palmcool',
    );
  });

  it('falls_back_to_the_first_company_of_that_kind', () => {
    expect(viewerFor('main_contractor', 'Gulf Build')?.companyId).toBe('gc-ironbark');
  });

  it('knows_nothing_of_an_unknown_party_type', () => {
    expect(viewerFor('nobody', undefined)).toBeUndefined();
  });
});
