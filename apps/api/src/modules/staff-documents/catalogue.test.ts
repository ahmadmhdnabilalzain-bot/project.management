import { PERMISSIONS, ROLE_GRANTS } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import {
  assertConsistent,
  requirementSeedKey,
  SEED_CATALOGUE,
  type SeedRequirement,
} from './catalogue.js';

const { documentTypes, staffRoles, requirements } = SEED_CATALOGUE;

function at<T>(rows: readonly T[], index: number): T {
  const row = rows[index];
  if (row === undefined) throw new Error(`no row ${String(index)}`);
  return row;
}

const rowsOf = (role: string | null): readonly SeedRequirement[] =>
  requirements.filter((row) => row.role === role);

const rowOf = (role: string | null, type: string): SeedRequirement | undefined =>
  rowsOf(role).find((row) => row.type === type);

describe('document types', () => {
  it('are the 49 of the research: 12 person, 24 competency and 13 company', () => {
    const codes = (prefix: string) =>
      documentTypes.filter((type) => type.code.startsWith(prefix)).length;

    expect(documentTypes).toHaveLength(49);
    expect([codes('P-'), codes('C-'), codes('O-')]).toEqual([12, 24, 13]);
  });

  it('keep rows of their own except the three external and the organisation licence', () => {
    const elsewhere = documentTypes.filter((type) => type.expirySource !== 'own');

    expect(elsewhere.map((type) => type.code).sort()).toEqual([
      'O-PERMIT',
      'O-TRADE',
      'O-VAT',
      'P-INDUCTION',
    ]);
  });

  it('classify every identity, immigration, employment, insurance, medical and licence file S3', () => {
    const personal = ['identity', 'immigration', 'employment', 'insurance', 'medical', 'licence'];
    const weaker = documentTypes.filter(
      (type) => personal.includes(type.domain) && type.sensitivity !== 'S3',
    );

    expect(weaker.map((type) => type.code)).toEqual([]);
  });

  it('flag exactly medical fitness and health insurance as health data', () => {
    expect(documentTypes.filter((type) => type.health).map((type) => type.code)).toEqual([
      'P-HEALTHINS',
      'P-MEDFIT',
    ]);
  });

  it('list alert offsets from the largest down, and none for a type without an expiry', () => {
    for (const type of documentTypes) {
      const offsets = type.defaultAlertOffsetsDays;

      expect(offsets, type.code).toEqual([...new Set(offsets)].sort((a, b) => b - a));
      if (!type.hasExpiry) expect(offsets, type.code).toEqual([]);
    }
  });
});

describe('staff roles and requirements', () => {
  it('cover the 22 positions of the research', () => {
    const positions = staffRoles.flatMap((role) => role.position ?? []);

    expect(new Set(positions).size).toBe(22);
  });

  it('ask every person for the baseline documents, visa and work permit of expatriates only', () => {
    expect(rowsOf(null).map((row) => [row.type, row.severity, row.appliesToRegime])).toEqual([
      ['P-PASSPORT', 'blocking', 'any'],
      ['P-RESVISA', 'blocking', 'expatriate'],
      ['P-EID', 'blocking', 'any'],
      ['P-WORKPERMIT', 'blocking', 'expatriate'],
      ['P-HEALTHINS', 'blocking', 'any'],
      ['P-MEDFIT', 'blocking', 'any'],
      ['P-ILOE', 'blocking', 'any'],
      ['P-EMPCONTRACT', 'advisory', 'any'],
    ]);
  });

  it('never let an unverified claim change a status', () => {
    const unverified = requirements.filter((row) => row.basis === 'unverified');

    expect(unverified.length).toBeGreaterThan(0);
    expect(unverified.filter((row) => row.severity !== 'advisory')).toEqual([]);
  });

  it('cite a page only where a row states a law', () => {
    expect(requirements.filter((row) => row.sourceRef !== null && row.basis !== 'law')).toEqual([]);
  });

  it('block an HSE manager without the certificate of the emirate', () => {
    expect(rowOf('hse_manager', 'C-OHS-DM')).toMatchObject({
      severity: 'blocking',
      basis: 'law',
      emirateProfile: 'dubai',
    });
    expect(rowOf('hse_manager', 'C-OSHAD')).toMatchObject({
      severity: 'blocking',
      emirateProfile: 'abu_dhabi',
    });
  });

  it('make a foreman conditional, and leave an electrician clear, for the demo story', () => {
    expect(rowOf('foreman', 'C-LIFTSUP')?.severity).toBe('conditional');
    expect(rowOf('electrician', 'C-ELEC')?.severity).toBe('advisory');
    expect(rowsOf('labourer')).toEqual([]);
  });

  it('give each requirement its own seed key', () => {
    const keys = requirements.map(requirementSeedKey);

    expect(new Set(keys).size).toBe(keys.length);
    expect(requirementSeedKey(at(rowsOf(null), 0))).toBe('baseline/P-PASSPORT/any/any');
  });
});

describe('seed consistency check', () => {
  const row = at(requirements, 0);

  it.each([
    ['an unknown document type', { ...row, type: 'P-NONE' }, 'unknown document type P-NONE'],
    ['an unknown staff role', { ...row, role: 'nobody' }, 'unknown staff role nobody'],
    ['a repeated requirement', row, 'duplicate requirement'],
  ])('refuses %s', (_name, extra, message) => {
    const broken = { ...SEED_CATALOGUE, requirements: [...requirements, extra] };

    expect(() => {
      assertConsistent(broken);
    }).toThrow(message);
  });
});

describe('who may change the catalogue', () => {
  const holders = (permission: string) =>
    Object.values(ROLE_GRANTS)
      .filter((role) => (role.permissions as readonly string[]).includes(permission))
      .map((role) => role.id);

  it.each(['document_type:edit', 'document_requirement:edit', 'document_type:view'])(
    'gives %s to the tenant administrator alone',
    (permission) => {
      expect(PERMISSIONS).toContain(permission);
      expect(holders(permission)).toEqual(['tenant_admin']);
    },
  );
});
