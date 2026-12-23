import { describe, expect, it } from 'vitest';
import { EMIRATE_CODES, type Jurisdiction } from '../../jurisdiction.js';
import { createRuleRegistry } from '../../registry.js';
import type { RecurringCertificateEntry } from '../clock-entry.js';
import { loadRuleRequirements } from '../load-requirements.js';
import { requirementEntrySchema, type RequirementEntryV2 } from '../requirement-entry.js';
import { validateAuthorityPack } from '../validate-pack.js';
import { AUTHORITY_CANDIDATE_PACKS, FEDERAL_AUTHORITY_PACK } from './index.js';
import { REFERENCE_LINKS } from './reference-links.js';

const AT = '2026-12-23';
const local = AUTHORITY_CANDIDATE_PACKS.filter((pack) => pack !== FEDERAL_AUTHORITY_PACK);
const registry = createRuleRegistry({
  packs: [...AUTHORITY_CANDIDATE_PACKS],
  context: 'non_production',
});
const dubai: Jurisdiction = { level: 'emirate', emirate: 'dubai' };

interface Value {
  readonly mark: string;
  readonly title: { readonly en: string; readonly ar: string };
  readonly basis: { readonly references: readonly string[] };
}
const valuesOf = (pack: (typeof AUTHORITY_CANDIDATE_PACKS)[number]): Value[] =>
  pack.rules.map((rule) => (rule.value as unknown as { value: Value }).value);

describe('the candidate authority packs', () => {
  it('are_one_federal_pack_and_one_per_emirate', () => {
    expect(local.map((pack) => pack.jurisdiction)).toEqual(
      expect.arrayContaining(EMIRATE_CODES.map((emirate) => ({ level: 'emirate', emirate }))),
    );
    expect(AUTHORITY_CANDIDATE_PACKS).toHaveLength(EMIRATE_CODES.length + 1);
  });

  it.each(AUTHORITY_CANDIDATE_PACKS.map((pack) => [pack.pack_id, pack] as const))(
    'passes_every_check_%s',
    (_id, pack) => {
      const included = pack === FEDERAL_AUTHORITY_PACK ? undefined : FEDERAL_AUTHORITY_PACK;
      expect(validateAuthorityPack(pack, included)).toEqual([]);
    },
  );

  it('are_marked_candidate_with_no_verified_source', () => {
    for (const pack of AUTHORITY_CANDIDATE_PACKS) {
      expect(pack.title).toMatch(/^CANDIDATE, not verified:/u);
      expect(pack.sources.every((source) => !source.verified)).toBe(true);
    }
  });

  it('are_refused_in_production', () => {
    const production = createRuleRegistry({
      packs: [...AUTHORITY_CANDIDATE_PACKS],
      context: 'production',
    });
    expect(() => production.list('authority.requirement', { jurisdiction: dubai, at: AT })).toThrow(
      /unverified/iu,
    );
  });

  it('give_every_entry_a_mark_both_names_and_a_known_reference', () => {
    for (const value of AUTHORITY_CANDIDATE_PACKS.flatMap(valuesOf)) {
      expect(['official_source_named', 'unverified']).toContain(value.mark);
      expect(value.title.en).not.toBe('');
      expect(value.title.ar).toMatch(/\p{Script=Arabic}/u);
      for (const id of value.basis.references) expect(REFERENCE_LINKS).toHaveProperty(id);
    }
  });

  it('claim_an_official_source_only_where_the_reference_checked_one', () => {
    for (const value of AUTHORITY_CANDIDATE_PACKS.flatMap(valuesOf)) {
      if (value.mark !== 'official_source_named') continue;
      expect(value.basis.references.some((id) => REFERENCE_LINKS[id]?.checked)).toBe(true);
    }
  });

  it('never_use_one_requirement_slug_in_two_of_the_packs_a_project_reads', () => {
    for (const pack of local) {
      const keys = [...FEDERAL_AUTHORITY_PACK.rules, ...pack.rules].map((rule) => rule.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('give_a_project_the_federal_items_with_those_of_its_emirate', () => {
    for (const emirate of EMIRATE_CODES) {
      const loaded = loadRuleRequirements(registry, {
        jurisdiction: { level: 'emirate', emirate },
        at: AT,
      });
      const packIds = new Set(loaded.map((rule) => rule.pin.packId));
      expect(packIds.size).toBe(2);
      for (const rule of loaded) {
        expect(requirementEntrySchema.safeParse(rule.entry).success).toBe(true);
      }
    }
  });

  it('leave_a_disputed_decision_time_unseeded_and_asked', () => {
    const loaded = loadRuleRequirements(registry, {
      jurisdiction: { level: 'emirate', emirate: 'ras_al_khaimah' },
      at: AT,
    });
    const permit = loaded.find((rule) => rule.slug === 'rak_building_permit')?.entry;
    expect(permit?.schema).toBe(2);
    if (permit?.schema !== 2) return;
    expect(permit.deadlines.filter((deadline) => deadline.by === 'authority')).toEqual([]);
    expect(permit.openQuestions.join(' ')).toMatch(/5 days.*30/u);
  });
});

describe('the values a reviewer watches', () => {
  it('match_the_table_so_that_a_changed_value_is_seen_in_review', async () => {
    const lines = AUTHORITY_CANDIDATE_PACKS.flatMap((pack) =>
      pack.rules.map((rule) => {
        const entry = (rule.value as { value: Record<string, unknown> }).value as Partial<
          RequirementEntryV2 & RecurringCertificateEntry
        >;
        const times = (entry.deadlines ?? []).map(
          (time) =>
            `${String(time.amount)} ${time.unit}${time.dayTypeStated === false ? ' (day type not stated)' : ''} ${time.direction} ${time.from} by ${time.by}`,
        );
        const validity =
          entry.every != null
            ? `every ${String(entry.every.amount)} ${entry.every.unit}`
            : entry.validityMonths != null
              ? `${String(entry.validityMonths)} months`
              : '-';
        return [
          rule.key.replace('authority.', ''),
          `time: ${times.join('; ') || '-'}`,
          `silence: ${entry.silence ?? '-'}`,
          `valid: ${validity}`,
          `source: ${(entry.basis?.references ?? []).join(' ')}`,
        ].join(' | ');
      }),
    );
    await expect(`${lines.join('\n')}\n`).toMatchFileSnapshot('./__snapshots__/values.txt');
  });
});
