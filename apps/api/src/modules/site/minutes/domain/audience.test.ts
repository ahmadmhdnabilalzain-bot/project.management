import { describe, expect, it } from 'vitest';
import { itemAudience } from './audience.js';

const companies = { issuer: 'cons', invited: ['gc'], readers: ['client'] };
const of = (item: Partial<Parameters<typeof itemAudience>[0]>) =>
  Object.fromEntries(
    itemAudience(
      { visibility: 'attendees_and_tagged', tagged: [], action: null, ...item },
      companies,
    ),
  );

describe('itemAudience', () => {
  it('gives_an_open_item_to_the_invited_the_tagged_and_the_readers', () => {
    expect(of({ tagged: ['mep'] })).toEqual({ mep: 'addressee', gc: 'copy', client: 'copy' });
  });

  it('gives_a_restricted_item_to_the_named_companies_only', () => {
    expect(of({ visibility: 'restricted', tagged: ['mep'] })).toEqual({ mep: 'addressee' });
  });

  it('names_the_acting_and_the_checking_company_also_of_a_restricted_item', () => {
    const action = { assignee: 'gc', checker: 'client' };
    expect(of({ visibility: 'restricted', action })).toEqual({
      gc: 'addressee',
      client: 'reviewer',
    });
  });

  it('gives_one_role_to_a_company_that_acts_and_checks_and_none_to_the_issuer', () => {
    expect(of({ action: { assignee: 'gc', checker: 'gc' } })).toEqual({
      gc: 'addressee',
      client: 'copy',
    });
    expect(of({ visibility: 'restricted', tagged: ['cons'] })).toEqual({});
  });
});
