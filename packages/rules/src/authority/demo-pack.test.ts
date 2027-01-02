import { describe, expect, it } from 'vitest';
import { computeContentHash } from '../content-hash.js';
import { createRuleRegistry } from '../registry.js';
import { DEMO_AUTHORITY_PACK, DEMO_AUTHORITY_PACK_ID } from './demo-pack.js';
import { deriveRequirementChanges } from './derive-requirements.js';
import { loadRuleRequirements } from './load-requirements.js';
import { RequirementRuleError } from './load-requirements.js';
import { REQUIREMENT_STAGES, STAGE_GATES } from './requirement-entry.js';
import { sealPack } from '../content-hash.js';
import { validEntry } from './fixtures.js';

const DUBAI = { level: 'emirate', emirate: 'dubai' } as const;
const QUERY = { jurisdiction: DUBAI, at: '2026-12-07' };

describe('the demo authority pack', () => {
  it('is_marked_as_synthetic_in_its_id_its_title_and_every_entry', () => {
    expect(DEMO_AUTHORITY_PACK.pack_id).toBe(DEMO_AUTHORITY_PACK_ID);
    expect(DEMO_AUTHORITY_PACK.title.startsWith('DEMO ONLY')).toBe(true);
    for (const rule of DEMO_AUTHORITY_PACK.rules) {
      expect(JSON.stringify(rule.value)).toContain('DEMO');
    }
  });

  it('has_no_verified_source_so_production_refuses_it', () => {
    expect(DEMO_AUTHORITY_PACK.sources.every((source) => !source.verified)).toBe(true);
    const registry = createRuleRegistry({ packs: [DEMO_AUTHORITY_PACK], context: 'production' });
    expect(() => registry.list('authority.requirement', QUERY)).toThrow(
      /unverified|RULE_PACK_UNVERIFIED/i,
    );
  });

  it('has_a_content_hash_that_matches_its_content', () => {
    const { content_hash: hash, ...draft } = DEMO_AUTHORITY_PACK;
    expect(hash).toBe(computeContentHash(draft));
  });

  it('covers_every_stage_and_every_gate_of_the_design', () => {
    const entries = loadRuleRequirements(
      createRuleRegistry({ packs: [DEMO_AUTHORITY_PACK], context: 'non_production' }),
      QUERY,
    );
    expect(new Set(entries.map(({ entry }) => entry.stage))).toEqual(new Set(REQUIREMENT_STAGES));
    expect(new Set(entries.map(({ entry }) => entry.gate).filter((gate) => gate !== null))).toEqual(
      new Set(STAGE_GATES),
    );
  });

  it('uses_only_demo_authorities', () => {
    const entries = loadRuleRequirements(
      createRuleRegistry({ packs: [DEMO_AUTHORITY_PACK], context: 'non_production' }),
      QUERY,
    );
    expect(entries.every(({ entry }) => entry.authorityKey.startsWith('demo.'))).toBe(true);
  });
});

describe('loadRuleRequirements', () => {
  const registry = createRuleRegistry({ packs: [DEMO_AUTHORITY_PACK], context: 'non_production' });

  it('returns_each_entry_with_the_pin_of_the_pack_it_came_from', () => {
    const entries = loadRuleRequirements(registry, QUERY);
    const requirements = DEMO_AUTHORITY_PACK.rules.filter((rule) =>
      rule.key.startsWith('authority.requirement.'),
    );
    expect(entries).toHaveLength(requirements.length);
    expect(entries[0]?.pin).toEqual({
      packId: DEMO_AUTHORITY_PACK_ID,
      packVersion: '1.0.0',
      packContentHash: DEMO_AUTHORITY_PACK.content_hash,
    });
  });

  it('returns_nothing_before_the_pack_is_effective', () => {
    expect(loadRuleRequirements(registry, { jurisdiction: DUBAI, at: '2025-12-31' })).toEqual([]);
  });

  it('returns_nothing_for_another_emirate', () => {
    expect(
      loadRuleRequirements(registry, {
        jurisdiction: { level: 'emirate', emirate: 'sharjah' },
        at: '2026-12-07',
      }),
    ).toEqual([]);
  });

  it('fails_with_the_key_when_a_loaded_entry_is_not_a_valid_requirement', () => {
    const broken = sealPack({
      pack_id: 'broken-pack',
      title: 'Broken',
      jurisdiction: DUBAI,
      version: '1.0.0',
      effective_from: '2026-01-01',
      sources: [
        {
          id: 's',
          title: 't',
          issuer: 'i',
          url: 'https://example.com/x',
          retrieved_on: '2026-12-07',
          verified: false,
        },
      ],
      rules: [
        {
          key: 'authority.requirement.bad',
          value: { type: 'parameters', value: { ...validEntry(), stage: 'XX' } },
          kind: 'contractual_default',
          source: 's',
        },
      ],
    });
    const brokenRegistry = createRuleRegistry({ packs: [broken], context: 'non_production' });
    expect(() => loadRuleRequirements(brokenRegistry, QUERY)).toThrow(RequirementRuleError);
    expect(() => loadRuleRequirements(brokenRegistry, QUERY)).toThrow(
      /authority\.requirement\.bad/,
    );
  });
});

describe('the generator over the demo pack', () => {
  const registry = createRuleRegistry({ packs: [DEMO_AUTHORITY_PACK], context: 'non_production' });
  const rules = loadRuleRequirements(registry, QUERY);
  const base = { rules, organisationsByPartyType: {}, existing: [], today: '2026-12-07' };

  it('is_deterministic_for_the_same_input', () => {
    const attributes = {
      buildingClass: 'non_villa',
      storeysAboveGround: 11,
      basementLevels: 2,
    } as const;
    expect(deriveRequirementChanges({ ...base, attributes })).toEqual(
      deriveRequirementChanges({ ...base, attributes }),
    );
  });

  it('makes_the_conditional_and_tall_building_items_depend_on_the_project_attributes', () => {
    const byKey = (attributes: Parameters<typeof deriveRequirementChanges>[0]['attributes']) =>
      new Map(
        deriveRequirementChanges({ ...base, attributes }).flatMap((change) =>
          change.kind === 'insert'
            ? [[change.row.requirementKey, change.row.applicability] as const]
            : [],
        ),
      );
    const tall = byKey({ buildingClass: 'non_villa', storeysAboveGround: 11, basementLevels: 2 });
    const low = byKey({ buildingClass: 'villa', storeysAboveGround: 2, basementLevels: 0 });
    const empty = byKey({});
    expect(tall.get('demo_civil_protection_design_approval')).toBe('applies');
    expect(low.get('demo_civil_protection_design_approval')).toBe('not_applicable');
    expect(empty.get('demo_civil_protection_design_approval')).toBe('unanswered');
    expect(tall.get('demo_shoring_permit')).toBe('applies');
    expect(low.get('demo_shoring_permit')).toBe('not_applicable');
    expect(tall.get('demo_utility_connection_noc')).toBe('unanswered');
  });
});
