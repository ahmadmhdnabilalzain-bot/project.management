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

  it('every shipped entry keeps the whole ceiling of its class, so no type is narrowed yet', async () => {
    const { PARTY_TYPE_NARROWING } = await import('./party-narrowing.js');
    const entries = Object.entries(PARTY_TYPE_NARROWING);
    expect(entries.length).toBeGreaterThan(0);
    for (const [type, entry] of entries) {
      expect(entry.permissions, type).toEqual(PARTY_CEILINGS[entry.class]);
    }
  });

  it('a principal without a party type id is judged by its class alone', async () => {
    const p = principal([assignment('site_engineer')], 'contractor');
    expect((await run(p, 'rfi:view')).effect).toBe('allow');
  });

  it('an unknown party type id fails closed on a ceiling-covered resource', async () => {
    const p = principal([assignment('site_engineer')], 'contractor', { partyTypeId: 'nope' });
    expect((await run(p, 'rfi:view')).reason).toBe(ReasonCode.PartyCeiling);
  });
});

describe('party type narrowing hook', () => {
  const mockNarrowing = (entry: { class: string; permissions: string[] }) => {
    vi.resetModules();
    vi.doMock('./party-narrowing.js', () => ({ PARTY_TYPE_NARROWING: { narrow: entry } }));
  };
  const p = principal([assignment('site_engineer')], 'contractor', { partyTypeId: 'narrow' });

  it('keeps a permission the type lists and drops the rest of the class ceiling', async () => {
    mockNarrowing({ class: 'contractor', permissions: ['rfi:view'] });
    expect((await run(p, 'rfi:view')).effect).toBe('allow');
    expect((await run(p, 'rfi:create')).reason).toBe(ReasonCode.PartyCeiling);
  });

  it('cannot widen: a permission outside the class ceiling stays denied', async () => {
    mockNarrowing({ class: 'consultant', permissions: ['rfi:view'] });
    const consultant = principal([assignment('site_engineer')], 'consultant', {
      partyTypeId: 'narrow',
    });
    expect((await run(consultant, 'rfi:create')).effect).toBe('deny');
  });

  it('a type mapped to a different class fails closed', async () => {
    mockNarrowing({ class: 'consultant', permissions: ['rfi:view'] });
    expect((await run(p, 'rfi:view')).reason).toBe(ReasonCode.PartyCeiling);
  });
});
