import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decide } from './decide.js';
import { assignment, principal, resource } from './fixtures.js';
import type { Permission } from './generated/catalogue.js';
import { ROLE_GRANTS, ROLE_IDS } from './generated/role-grants.js';
import { ReasonCode } from './model.js';
import {
  PARTY_TYPE_CLASSES,
  PARTY_TYPE_EXCLUSIONS,
  PARTY_TYPE_NARROWING,
  UNNARROWED_PARTY_TYPES,
} from './party-narrowing.js';

const excluded = [...new Set(Object.values(PARTY_TYPE_EXCLUSIONS).flat())];

const reasonFor = (permission: Permission, partyTypeId?: string) => {
  const roleId = ROLE_IDS.find(
    (id) =>
      ROLE_GRANTS[id].permissions.includes(permission) &&
      ROLE_GRANTS[id].parties.includes('developer'),
  );
  if (roleId === undefined) throw new Error(`no developer role holds ${permission}`);
  const p = principal(
    [assignment(roleId, { scope: { level: 'tenant' } })],
    'developer',
    partyTypeId === undefined ? {} : { partyTypeId },
  );
  return decide({ principal: p, permission, resource: resource() }).reason;
};

// A forgotten field must never read as "not excluded".
describe('a permission with a party-type exclusion needs a known party type', () => {
  it('has something to check', () => {
    expect(excluded).toContain('contract:view_value');
  });

  it.each(excluded)('%s is denied without a party type', (permission) => {
    expect(reasonFor(permission)).toBe(ReasonCode.PartyTypeRequired);
  });

  it.each(excluded)('%s is denied for an unknown party type', (permission) => {
    expect(reasonFor(permission, 'nope')).toBe(ReasonCode.PartyTypeRequired);
  });

  it.each(excluded)('%s is denied for a type of another class', (permission) => {
    expect(reasonFor(permission, 'lead_consultant')).toBe(ReasonCode.PartyTypeRequired);
  });

  it.each(excluded)('%s is allowed for the developer type', (permission) => {
    expect(reasonFor(permission, 'developer')).toBe(ReasonCode.Allowed);
  });

  it.each(Object.entries(PARTY_TYPE_EXCLUSIONS))('%s is denied what it excludes', (id, list) => {
    for (const permission of list) {
      expect(reasonFor(permission, id), permission).toBe(ReasonCode.PartyCeiling);
    }
  });

  // Otherwise the first builder that sets the field would lose every ceiling-covered permission.
  it('a known type with no narrowing entry keeps its class ceiling', () => {
    expect(reasonFor('contract:view', 'developer')).toBe(ReasonCode.Allowed);
    expect(reasonFor('contract:view', 'pmc')).toBe(ReasonCode.Allowed);
  });

  it('knows exactly the party types of spec 01 3.7', () => {
    const spec = readFileSync(
      new URL('../../../docs/product/modules/01-platform-core.md', import.meta.url),
      'utf8',
    );
    const rows = spec.matchAll(
      /^\| `([a-z_]+)` \| (?:ownership|consultancy|execution|verification)[^|]*\| `([a-z]+)` \|/gm,
    );
    expect(Object.fromEntries([...rows].map((row) => [row[1], row[2]]))).toEqual(
      PARTY_TYPE_CLASSES,
    );
  });
});

// A type that spec 01 3.7 narrows must never get the whole class ceiling because its narrowing
// is not encoded yet.
describe('party types the spec narrows', () => {
  const rows = [
    ...readFileSync(
      new URL('../../../docs/product/modules/01-platform-core.md', import.meta.url),
      'utf8',
    ).matchAll(
      /^\| `([a-z_]+)` \| (?:ownership|consultancy|execution|verification)[^|]*\| `[a-z]+` \| ([^|]+)\|/gm,
    ),
  ].map((row) => ({ id: row[1] ?? '', narrowing: row[2] ?? '' }));
  const spec = new Map(rows.map((row) => [row.id, row.narrowing]));
  const narrowed = rows.filter((row) => !row.narrowing.startsWith('none')).map((row) => row.id);

  // A class with no login keeps nothing even where the spec says "none" (L-061).
  it('lists as unnarrowed only types the spec marks "none"', () => {
    for (const id of UNNARROWED_PARTY_TYPES) expect(spec.get(id), id).toMatch(/^none/);
    expect([...UNNARROWED_PARTY_TYPES].sort()).toEqual([
      'commissioning_agent',
      'developer',
      'lead_consultant',
      'main_contractor',
      'mep_consultant',
      'pmc',
    ]);
  });

  it.each(narrowed)('%s has a narrowing entry', (id) => {
    expect(Object.keys(PARTY_TYPE_NARROWING)).toContain(id);
  });
});
