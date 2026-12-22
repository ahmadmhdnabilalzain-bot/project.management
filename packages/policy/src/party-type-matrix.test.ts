import { describe, expect, it } from 'vitest';
import { exceedsPartyCeiling, roleOf } from './decision-rules.js';
import { assignment, principal } from './fixtures.js';
import { PARTY_CEILING_RESOURCES, PARTY_CEILINGS, type Permission } from './generated/catalogue.js';
import type { PartyType } from './model.js';
import { PARTY_TYPE_CLASSES, PARTY_TYPE_NARROWING, PARTY_TYPE_RULES } from './party-narrowing.js';

const TYPES = Object.keys(PARTY_TYPE_CLASSES);
const ceilings: Readonly<Record<string, readonly Permission[]>> = PARTY_CEILINGS;
// Only resources with a spec 01 3.4.1 row are subject to the ceiling, so only they can be narrowed.
const COVERED = [...new Set(Object.values(ceilings).flat())]
  .filter((permission) => PARTY_CEILING_RESOURCES.includes(permission.split(':')[0] ?? ''))
  .sort();
const RECORD_ONLY = [
  'authority',
  'domestic_subcontractor',
  'fm_operator',
  'master_developer',
  'nominated_subcontractor',
  'supplier',
  'manpower_agency',
  'insurer_broker',
  'bonding_bank',
];

const role = roleOf(assignment('site_engineer'));
if (!role) throw new Error('site_engineer is a built-in role');

/** What `decide` keeps of the class ceiling for a party type. */
function cell(type: string, permission: Permission): 'x' | '-' | '.' {
  const partyType = PARTY_TYPE_CLASSES[type] ?? '';
  if (!(ceilings[partyType] ?? []).includes(permission)) return '.';
  const who = principal([assignment('site_engineer')], partyType as PartyType, {
    partyTypeId: type,
  });
  return exceedsPartyCeiling(who, role as NonNullable<typeof role>, permission) ? '-' : 'x';
}

const kept = (type: string): Permission[] => COVERED.filter((p) => cell(type, p) === 'x');

describe('party types against every ceiling-covered permission', () => {
  it('matches the committed matrix (x kept, - taken away by the type, . not in the class)', async () => {
    const lines = COVERED.map((p) => [p, ...TYPES.map((type) => cell(type, p))].join('\t'));

    await expect(
      `${['permission', ...TYPES].join('\t')}\n${lines.join('\n')}\n`,
    ).toMatchFileSnapshot('../party-type-matrix.tsv');
  });

  it('has a rule for every party type, so a new type fails here', () => {
    expect(Object.keys(PARTY_TYPE_RULES).sort()).toEqual([...TYPES].sort());
  });

  it.each(Object.entries(PARTY_TYPE_NARROWING))('%s only takes away', (_type, entry) => {
    expect(entry.permissions.filter((p) => !(ceilings[entry.class] ?? []).includes(p))).toEqual([]);
  });

  it('names only permissions and resources its class ceiling has (no typo takes nothing)', () => {
    const unknown = Object.entries(PARTY_TYPE_RULES).flatMap(([type, rule]) => {
      const ceiling = ceilings[PARTY_TYPE_CLASSES[type] ?? ''] ?? [];
      const resources = ceiling.map((p) => p.split(':')[0]);
      if (rule.keep === 'except') return rule.removes.filter((p) => !ceiling.includes(p));
      if (rule.keep !== 'only') return [];
      return [...rule.resources, ...rule.viewOnly].filter((r) => !resources.includes(r));
    });

    expect(unknown).toEqual([]);
  });

  it.each(RECORD_ONLY)('%s holds nothing under a ceiling', (type) => {
    expect(kept(type)).toEqual([]);
  });

  it.each(
    TYPES.filter((type) => PARTY_TYPE_CLASSES[type] === 'consultant' || /^(pmc|cost_)/.test(type)),
  )('%s sees no contract value and no payment-claim amount', (type) => {
    expect(kept(type)).not.toContain('contract:view_value');
    expect(kept(type)).not.toContain('ipc:view_amount');
  });
});
