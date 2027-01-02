import { describe, expect, it } from 'vitest';
import { companiesOf, mayTakeCopy, type Place } from './standing.js';

const place = (more: Partial<Place> = {}): Place => ({
  organisationId: 'org',
  partyType: 'main_contractor',
  status: 'active',
  accessMode: 'user',
  deleted: false,
  ...more,
});
const of = (...places: Place[]) => companiesOf(places).get('org');

const record = place({ partyType: 'domestic_subcontractor', accessMode: 'record_only' });

describe('how a company with several places stands', () => {
  it('counts_the_kinds_of_its_active_places_with_a_login_only', () => {
    const found = of(
      place(),
      place({ partyType: 'developer', status: 'invited' }),
      place({ partyType: 'pmc', status: 'suspended' }),
      place({ partyType: 'cost_consultant', deleted: true }),
      record,
    );

    expect(found).toMatchObject({ standing: 'active', hasLogin: true });
    expect(found?.partyTypes).toEqual(['main_contractor']);
  });

  it.each(['suspended', 'invited'])(
    'is_not_made_active_by_a_place_without_a_login_while_%s',
    (status) => {
      expect(of(place({ status }), record)?.standing).not.toBe('active');
    },
  );

  it('is_a_company_without_a_login_once_the_places_with_one_have_ended', () => {
    expect(of(place({ status: 'removed' }), record)).toMatchObject({
      standing: 'active',
      hasLogin: false,
    });
  });

  it('is_still_named_as_having_left_when_nothing_else_remains', () => {
    expect(of(place({ status: 'removed' }))).toMatchObject({
      standing: 'left',
      hasLogin: false,
      hadLogin: true,
    });
  });

  it('keeps_the_kinds_of_a_suspended_company_so_that_it_can_be_named', () => {
    const found = of(place({ partyType: 'developer', status: 'suspended' }));

    expect(found?.partyTypes).toEqual(['developer']);
  });

  it('has_no_login_when_it_never_had_one', () => {
    expect(of(record)).toMatchObject({ standing: 'active', hasLogin: false });
  });
});

describe('whether a held-back copy can be given', () => {
  it('asks_for_a_login_as_well_as_an_active_company', () => {
    expect(mayTakeCopy(of(place()))).toBe(true);
    expect(mayTakeCopy(of(record))).toBe(false);
    expect(mayTakeCopy(of(place({ status: 'suspended' })))).toBe(false);
    expect(mayTakeCopy(undefined)).toBe(false);
  });
});
