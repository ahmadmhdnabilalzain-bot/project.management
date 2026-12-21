import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ACCESS_MODES,
  checkPartyAppointment,
  isAccessModeAllowed,
  LEGACY_PARTY_TYPE_MAP,
  PARTY_CLASSES,
  PARTY_TIERS,
  PARTY_TYPE_CATALOGUE,
  PARTY_TYPES,
  partyClassOf,
  partyTierOf,
  SPECIALISMS,
  SPECIALISMS_BY_TYPE,
} from './party-catalogue.js';
import { inviteParticipantSchema } from './index.js';

const ID = '00000000-0000-4000-8000-000000000001';
const base = { projectId: ID, organisationId: ID };

describe('party catalogue v2', () => {
  it('defines every type exactly once and no type outside the list', () => {
    expect(new Set(PARTY_TYPES).size).toBe(PARTY_TYPES.length);
    expect(Object.keys(PARTY_TYPE_CATALOGUE).sort()).toEqual([...PARTY_TYPES].sort());
  });

  it('uses every class and every tier, and only known ones', () => {
    const classes = new Set(PARTY_TYPES.map(partyClassOf));
    expect([...classes].sort()).toEqual([...PARTY_CLASSES].sort());
    const tiers = new Set(PARTY_TYPES.map(partyTierOf));
    expect([...tiers].sort()).toEqual([...PARTY_TIERS].sort());
  });

  it.each([
    ['pmc', 'developer', 'ownership'],
    ['cost_consultant', 'developer', 'ownership'],
    ['mep_consultant', 'consultant', 'consultancy'],
    ['enabling_contractor', 'contractor', 'execution'],
    ['nominated_subcontractor', 'subcontractor', 'execution'],
    ['manpower_agency', 'supplier', 'execution'],
    ['tpi_agency', 'verifier', 'verification'],
    ['bonding_bank', 'financier', 'execution'],
    ['master_developer', 'authority', 'verification'],
    ['fm_operator', 'operator', 'verification'],
  ] as const)('%s is class %s, tier %s (PARTIES.md section 1.1 and 1.2)', (type, cls, tier) => {
    expect(partyClassOf(type)).toBe(cls);
    expect(partyTierOf(type)).toBe(tier);
  });

  it('keeps authorities, master developers and FM operators record-only for good (L-040, L-042)', () => {
    for (const type of ['authority', 'master_developer', 'fm_operator'] as const) {
      expect(isAccessModeAllowed(type, 'user'), type).toBe(false);
      expect(isAccessModeAllowed(type, 'record_only'), type).toBe(true);
    }
  });

  it('gives no login to the subcontractor and supplier classes (L-061)', () => {
    const recordOnly = PARTY_TYPES.filter((type) =>
      ['subcontractor', 'supplier'].includes(partyClassOf(type)),
    );

    expect(recordOnly).toEqual([
      'nominated_subcontractor',
      'domestic_subcontractor',
      'supplier',
      'manpower_agency',
    ]);
    for (const type of recordOnly) {
      expect(PARTY_TYPE_CATALOGUE[type].accessModes, type).toEqual(['record_only']);
    }
  });

  it('defaults to a mode the type allows, for every type', () => {
    for (const type of PARTY_TYPES) {
      const { defaultAccessMode } = PARTY_TYPE_CATALOGUE[type];
      expect(ACCESS_MODES).toContain(defaultAccessMode);
      expect(isAccessModeAllowed(type, defaultAccessMode), type).toBe(true);
    }
  });

  it('sends every legacy id to a type of the same class, as spec 01 R-55 words it', () => {
    expect(LEGACY_PARTY_TYPE_MAP).toEqual({
      developer: 'developer',
      consultant: 'lead_consultant',
      contractor: 'main_contractor',
      subcontractor: 'domestic_subcontractor',
      supplier: 'supplier',
    });
    for (const [legacy, type] of Object.entries(LEGACY_PARTY_TYPE_MAP)) {
      expect(partyClassOf(type), legacy).toBe(legacy);
    }
  });

  it('accepts a specialism only for the types that take one, with values from the right list', () => {
    expect(Object.keys(SPECIALISMS_BY_TYPE).sort()).toEqual([
      'design_subconsultant',
      'domestic_subcontractor',
      'nominated_subcontractor',
    ]);
    for (const list of Object.values(SPECIALISMS_BY_TYPE)) {
      for (const value of list) expect(SPECIALISMS).toContain(value);
    }
  });

  describe('checkPartyAppointment', () => {
    const ok = { accessMode: 'user', specialism: null, authorityKind: null } as const;

    it('passes a plain login appointment', () => {
      expect(checkPartyAppointment({ ...ok, partyType: 'main_contractor' })).toBeUndefined();
    });

    it('refuses a login for a record-only party', () => {
      expect(checkPartyAppointment({ ...ok, partyType: 'authority' })).toBe(
        'ACCESS_MODE_NOT_ALLOWED',
      );
      expect(checkPartyAppointment({ ...ok, partyType: 'fm_operator' })).toBe(
        'ACCESS_MODE_NOT_ALLOWED',
      );
    });

    it('lets a type that gains a login later take either mode', () => {
      for (const accessMode of ACCESS_MODES) {
        expect(
          checkPartyAppointment({ ...ok, partyType: 'testing_lab', accessMode }),
        ).toBeUndefined();
      }
    });

    it('refuses a specialism on a type that takes none, or from the other list', () => {
      expect(
        checkPartyAppointment({ ...ok, partyType: 'main_contractor', specialism: 'mep' }),
      ).toBe('SPECIALISM_NOT_ALLOWED');
      expect(
        checkPartyAppointment({
          ...ok,
          partyType: 'domestic_subcontractor',
          accessMode: 'record_only',
          specialism: 'bim',
        }),
      ).toBe('SPECIALISM_NOT_ALLOWED');
      expect(
        checkPartyAppointment({ ...ok, partyType: 'design_subconsultant', specialism: 'bim' }),
      ).toBeUndefined();
    });

    it('refuses an authority kind on any type but authority', () => {
      expect(checkPartyAppointment({ ...ok, partyType: 'pmc', authorityKind: 'utility' })).toBe(
        'AUTHORITY_KIND_NOT_ALLOWED',
      );
      expect(
        checkPartyAppointment({
          accessMode: 'record_only',
          partyType: 'authority',
          specialism: null,
          authorityKind: 'civil_defence',
        }),
      ).toBeUndefined();
    });
  });

  describe('inviteParticipantSchema', () => {
    it('takes the catalogue default access mode when none is named', () => {
      expect(inviteParticipantSchema.safeParse({ ...base, partyType: 'authority' }).success).toBe(
        true,
      );
      expect(
        inviteParticipantSchema.safeParse({ ...base, partyType: 'main_contractor' }).success,
      ).toBe(true);
    });

    it('refuses a login for a record-only party, with the field named', () => {
      const result = inviteParticipantSchema.safeParse({
        ...base,
        partyType: 'authority',
        accessMode: 'user',
      });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(['accessMode']);
    });

    it('refuses a retired v1 id', () => {
      for (const legacy of ['consultant', 'contractor', 'subcontractor']) {
        expect(inviteParticipantSchema.safeParse({ ...base, partyType: legacy }).success).toBe(
          false,
        );
      }
    });

    it('refuses a specialism on the wrong type and an authority kind on the wrong type', () => {
      expect(
        inviteParticipantSchema.safeParse({ ...base, partyType: 'pmc', specialism: 'mep' }).success,
      ).toBe(false);
      expect(
        inviteParticipantSchema.safeParse({ ...base, partyType: 'pmc', authorityKind: 'utility' })
          .success,
      ).toBe(false);
    });
  });

  it('agrees with the demo seed checker on class and tier for every type it knows', () => {
    const source = readFileSync(
      fileURLToPath(new URL('../../../../scripts/check_demo_seed.py', import.meta.url)),
      'utf8',
    );
    const rows = [
      ...source.matchAll(/^\s+"([a-z_]+)": \("([a-z]+)", "([a-z]+)", "(user|record)", "R\d"\),$/gm),
    ];
    expect(rows.length).toBeGreaterThan(10);
    // L-061 made these record-only. The seed checker and the seed still give them `user` mode and
    // personas until the seed slice changes both.
    const seedStillGivesLogin = new Set([
      'nominated_subcontractor',
      'domestic_subcontractor',
      'supplier',
      'manpower_agency',
    ]);
    for (const [, type, cls, tier, mode] of rows) {
      // L-055 removed `escrow_bank`. The seed checker and the seed still carry it until the seed owner
      // drops it, so it is the one type the checker may have and the catalogue may not.
      if (type === 'escrow_bank') continue;
      const known = PARTY_TYPES.find((t) => t === type);
      expect(known, `${String(type)} is in the contract catalogue`).toBeDefined();
      if (known === undefined) continue;
      expect(partyClassOf(known), `${known} class`).toBe(cls);
      expect(partyTierOf(known), `${known} tier`).toBe(tier);
      // The seed's R1 mode: `record` is the contract's record_only, and a seed `user` type allows login.
      if (seedStillGivesLogin.has(known)) continue;
      expect(
        isAccessModeAllowed(known, mode === 'record' ? 'record_only' : 'user'),
        `${known} mode`,
      ).toBe(true);
    }
  });
});
