import type * as Narrowing from './party-narrowing.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assignment, principal, resource } from './fixtures.js';
import { PARTY_CEILINGS, PARTY_CLASS_IDS, type Permission } from './generated/catalogue.js';
import { ReasonCode } from './model.js';

const run = async (p: ReturnType<typeof principal>, permission: Permission) => {
  const { decide } = await import('./decide.js');
  return decide({ principal: p, permission, resource: resource() });
};

afterEach(() => {
  vi.resetModules();
  vi.doUnmock('./party-narrowing.js');
});

describe('party classes are data (L-038)', () => {
  it('the generated class ids are exactly the keys of the generated ceilings', () => {
    expect([...PARTY_CLASS_IDS].sort()).toEqual(Object.keys(PARTY_CEILINGS).sort());
  });

  it('the shipped narrowing table is empty, so a party type changes nothing', async () => {
    const { PARTY_TYPE_NARROWING } = await import('./party-narrowing.js');
    expect(Object.keys(PARTY_TYPE_NARROWING)).toEqual([]);
  });

  it('a principal without a party type id gets nothing under a ceiling', async () => {
    const p = principal([assignment('site_engineer')], 'contractor', { partyTypeId: undefined });
    expect((await run(p, 'rfi:view')).reason).toBe(ReasonCode.PartyTypeRequired);
  });

  it('an unknown party type id fails closed on a ceiling-covered resource', async () => {
    const p = principal([assignment('site_engineer')], 'contractor', { partyTypeId: 'nope' });
    expect((await run(p, 'rfi:view')).reason).toBe(ReasonCode.PartyTypeRequired);
  });
});

describe('party type narrowing hook', () => {
  const mockNarrowing = (
    entry: { class: string; permissions: string[] },
    principalClass = 'contractor',
  ) => {
    vi.resetModules();
    vi.doMock('./party-narrowing.js', () => ({
      PARTY_TYPE_NARROWING: { narrow: entry },
      PARTY_TYPE_EXCLUSIONS: {},
      PARTY_TYPE_CLASSES: { narrow: principalClass },
      UNNARROWED_PARTY_TYPES: new Set(),
    }));
  };
  const p = principal([assignment('site_engineer')], 'contractor', { partyTypeId: 'narrow' });

  it('keeps a permission the type lists and drops the rest of the class ceiling', async () => {
    mockNarrowing({ class: 'contractor', permissions: ['rfi:view'] });
    expect((await run(p, 'rfi:view')).effect).toBe('allow');
    expect((await run(p, 'rfi:create')).reason).toBe(ReasonCode.PartyCeiling);
  });

  it('cannot widen: a permission outside the class ceiling stays denied', async () => {
    mockNarrowing({ class: 'consultant', permissions: ['rfi:view'] }, 'consultant');
    const consultant = principal([assignment('site_engineer')], 'consultant', {
      partyTypeId: 'narrow',
    });
    expect((await run(consultant, 'rfi:create')).reason).toBe(ReasonCode.PartyCeiling);
  });

  it('a type mapped to a different class fails closed', async () => {
    mockNarrowing({ class: 'consultant', permissions: ['rfi:view'] });
    expect((await run(p, 'rfi:view')).reason).toBe(ReasonCode.PartyCeiling);
  });
});

// Once party types get narrowing entries, an entry that lists the value must still not grant it.
describe('party type exclusions beat a narrowing entry', () => {
  it.each(['pmc', 'cost_consultant'])('denies %s the contract value', async (partyTypeId) => {
    vi.resetModules();
    const exclusions = await vi.importActual<typeof Narrowing>('./party-narrowing.js');
    vi.doMock('./party-narrowing.js', () => ({
      PARTY_TYPE_NARROWING: {
        [partyTypeId]: { class: 'developer', permissions: ['contract:view_value'] },
      },
      PARTY_TYPE_EXCLUSIONS: exclusions.PARTY_TYPE_EXCLUSIONS,
      PARTY_TYPE_CLASSES: exclusions.PARTY_TYPE_CLASSES,
      UNNARROWED_PARTY_TYPES: exclusions.UNNARROWED_PARTY_TYPES,
    }));
    const { exceedsPartyCeiling } = await import('./decision-rules.js');
    const { ROLE_GRANTS } = await import('./generated/role-grants.js');
    const p = principal([], 'developer', { partyTypeId });
    expect(exceedsPartyCeiling(p, ROLE_GRANTS.project_director, 'contract:view_value')).toBe(true);
  });
});
