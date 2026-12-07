import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type DeriveInput,
  deriveRequirementChanges,
  type ExistingRequirement,
  type RequirementChange,
  type RuleRequirement,
} from './derive-requirements.js';
import { validEntry } from './fixtures.js';
import type { RequirementEntry } from './requirement-entry.js';

const PIN = {
  packId: 'demo-test',
  packVersion: '1.0.0',
  packContentHash: `sha256:${'a'.repeat(64)}`,
};
const TODAY = '2026-12-07';

const rule = (slug: string, overrides: Partial<RequirementEntry> = {}): RuleRequirement => ({
  slug,
  entry: validEntry(overrides),
  pin: PIN,
});

const input = (overrides: Partial<DeriveInput> = {}): DeriveInput => ({
  rules: [],
  attributes: {},
  organisationsByPartyType: {},
  existing: [],
  today: TODAY,
  ...overrides,
});

/** Applies a plan to the existing rows, the way the repository will, so a second run can be compared. */
function apply(
  existing: readonly ExistingRequirement[],
  changes: readonly RequirementChange[],
): ExistingRequirement[] {
  const rows = new Map(existing.map((row) => [row.requirementKey, row]));
  for (const change of changes) {
    if (change.kind === 'insert') {
      rows.set(change.row.requirementKey, {
        requirementKey: change.row.requirementKey,
        origin: 'rule_pack',
        decision: 'open',
        hasEvidence: false,
        ruleWithdrawnOn: null,
      });
      continue;
    }
    const row = rows.get(change.requirementKey);
    if (row === undefined) throw new Error('The plan names a row that does not exist.');
    if (change.kind === 'withdraw') rows.set(row.requirementKey, { ...row, decision: 'withdrawn' });
    if (change.kind === 'flag_withdrawn')
      rows.set(row.requirementKey, { ...row, ruleWithdrawnOn: change.on });
    if (change.kind === 'reinstate')
      rows.set(row.requirementKey, { ...row, decision: 'open', ruleWithdrawnOn: null });
  }
  return [...rows.values()];
}

const row = (
  requirementKey: string,
  overrides: Partial<ExistingRequirement> = {},
): ExistingRequirement => ({
  requirementKey,
  origin: 'rule_pack',
  decision: 'open',
  hasEvidence: false,
  ruleWithdrawnOn: null,
  ...overrides,
});

describe('deriveRequirementChanges', () => {
  it('inserts_a_row_for_each_entry_a_project_does_not_have_yet', () => {
    const changes = deriveRequirementChanges(input({ rules: [rule('a'), rule('b')] }));
    expect(changes.map((change) => change.kind)).toEqual(['insert', 'insert']);
  });

  it('copies_the_entry_and_the_pack_pin_onto_the_new_row', () => {
    const [change] = deriveRequirementChanges(
      input({ rules: [rule('a', { validityMonths: 12, dependsOn: [] })] }),
    );
    expect(change).toMatchObject({
      kind: 'insert',
      row: {
        requirementKey: 'a',
        origin: 'rule_pack',
        titleEn: 'DEMO: Test item',
        titleAr: null,
        validityMonths: 12,
        applicability: 'applies',
        obtainedByPartyType: 'lead_consultant',
        pin: PIN,
      },
    });
  });

  it('orders_inserts_by_stage_then_slug_whatever_order_the_rules_arrive_in', () => {
    const rules = [
      rule('z', { stage: 'PD' }),
      rule('b', { stage: 'CP' }),
      rule('a', { stage: 'PD' }),
      rule('c', { stage: 'DS' }),
    ];
    const keys = (list: readonly RuleRequirement[]): string[] =>
      deriveRequirementChanges(input({ rules: list })).map((change) =>
        change.kind === 'insert' ? change.row.requirementKey : '',
      );
    expect(keys(rules)).toEqual(['a', 'z', 'c', 'b']);
    expect(keys([...rules].reverse())).toEqual(['a', 'z', 'c', 'b']);
  });

  it('refuses_a_rule_list_with_the_same_slug_twice', () => {
    expect(() => deriveRequirementChanges(input({ rules: [rule('a'), rule('a')] }))).toThrow(
      /appears twice/,
    );
  });

  it('plans_nothing_for_a_row_that_exists_so_it_keeps_its_evidence_and_answers', () => {
    const changes = deriveRequirementChanges(
      input({ rules: [rule('a')], existing: [row('a', { hasEvidence: true })] }),
    );
    expect(changes).toEqual([]);
  });

  describe('who obtains it', () => {
    const rules = [rule('a')];
    it('assigns_the_one_organisation_of_the_default_party_type', () => {
      const [change] = deriveRequirementChanges(
        input({ rules, organisationsByPartyType: { lead_consultant: ['org-1'] } }),
      );
      expect(change).toMatchObject({ row: { obtainedByOrgId: 'org-1' } });
    });
    it('leaves_it_unassigned_when_there_is_none', () => {
      const [change] = deriveRequirementChanges(input({ rules }));
      expect(change).toMatchObject({ row: { obtainedByOrgId: null } });
    });
    it('leaves_it_unassigned_when_there_are_two_so_the_host_picks', () => {
      const [change] = deriveRequirementChanges(
        input({ rules, organisationsByPartyType: { lead_consultant: ['org-1', 'org-2'] } }),
      );
      expect(change).toMatchObject({ row: { obtainedByOrgId: null } });
    });
  });

  describe('applicability at creation', () => {
    it('starts_not_applicable_when_a_predicate_fails', () => {
      const rules = [rule('a', { appliesWhen: [{ attr: 'storeysAboveGround', gte: 4 }] })];
      const [change] = deriveRequirementChanges(
        input({ rules, attributes: { storeysAboveGround: 2 } }),
      );
      expect(change).toMatchObject({ row: { applicability: 'not_applicable' } });
    });
    it('starts_unanswered_when_the_attribute_is_empty', () => {
      const rules = [rule('a', { appliesWhen: [{ attr: 'storeysAboveGround', gte: 4 }] })];
      const [change] = deriveRequirementChanges(input({ rules }));
      expect(change).toMatchObject({ row: { applicability: 'unanswered' } });
    });
  });

  describe('an entry that left the pack', () => {
    it('withdraws_the_row_when_no_evidence_exists', () => {
      expect(deriveRequirementChanges(input({ existing: [row('old')] }))).toEqual([
        { kind: 'withdraw', requirementKey: 'old' },
      ]);
    });
    it('flags_the_row_with_the_day_when_evidence_exists', () => {
      expect(
        deriveRequirementChanges(input({ existing: [row('old', { hasEvidence: true })] })),
      ).toEqual([{ kind: 'flag_withdrawn', requirementKey: 'old', on: TODAY }]);
    });
    it('flags_rather_than_withdraws_a_waived_row', () => {
      expect(
        deriveRequirementChanges(input({ existing: [row('old', { decision: 'waived' })] })),
      ).toEqual([{ kind: 'flag_withdrawn', requirementKey: 'old', on: TODAY }]);
    });
    it('does_not_touch_a_row_a_tenant_added', () => {
      expect(
        deriveRequirementChanges(input({ existing: [row('tenant_x', { origin: 'tenant' })] })),
      ).toEqual([]);
    });
    it('does_not_repeat_a_withdrawal_or_a_flag', () => {
      const existing = [
        row('a', { decision: 'withdrawn' }),
        row('b', { hasEvidence: true, ruleWithdrawnOn: '2026-11-01' }),
      ];
      expect(deriveRequirementChanges(input({ existing }))).toEqual([]);
    });
    it('reinstates_a_row_whose_entry_is_back', () => {
      const existing = [
        row('a', { decision: 'withdrawn' }),
        row('b', { ruleWithdrawnOn: '2026-11-01' }),
      ];
      const changes = deriveRequirementChanges(input({ rules: [rule('a'), rule('b')], existing }));
      expect(changes).toEqual([
        { kind: 'reinstate', requirementKey: 'a' },
        { kind: 'reinstate', requirementKey: 'b' },
      ]);
    });
  });

  describe('properties', () => {
    const slugs = fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f');
    const stages = fc.constantFrom('PD', 'DS', 'BC', 'CN', 'TC', 'CP' as const);
    const rules = fc
      .uniqueArray(fc.tuple(slugs, stages), { selector: ([slug]) => slug, maxLength: 6 })
      .map((pairs) => pairs.map(([slug, stage]) => rule(slug, { stage })));
    const existing = fc
      .uniqueArray(
        fc.tuple(
          slugs,
          fc.boolean(),
          fc.constantFrom<ExistingRequirement['decision']>('open', 'waived', 'withdrawn'),
        ),
        {
          selector: ([slug]) => slug,
          maxLength: 6,
        },
      )
      .map((rows) =>
        rows.map(([slug, hasEvidence, decision]) => row(slug, { hasEvidence, decision })),
      );

    it('is_idempotent_a_second_run_on_the_result_plans_nothing', () => {
      fc.assert(
        fc.property(rules, existing, (ruleList, rows) => {
          const first = deriveRequirementChanges(input({ rules: ruleList, existing: rows }));
          expect(
            deriveRequirementChanges(input({ rules: ruleList, existing: apply(rows, first) })),
          ).toEqual([]);
        }),
      );
    });

    it('is_deterministic_regardless_of_the_order_of_rules_and_rows', () => {
      fc.assert(
        fc.property(rules, existing, (ruleList, rows) => {
          const forward = deriveRequirementChanges(input({ rules: ruleList, existing: rows }));
          const backward = deriveRequirementChanges(
            input({ rules: [...ruleList].reverse(), existing: [...rows].reverse() }),
          );
          expect(backward).toEqual(forward);
        }),
      );
    });

    it('never_plans_to_delete_and_never_touches_a_tenant_row', () => {
      fc.assert(
        fc.property(rules, existing, (ruleList, rows) => {
          const tenantRows = rows.map((existingRow) => ({
            ...existingRow,
            origin: 'tenant' as const,
          }));
          const changes = deriveRequirementChanges(
            input({ rules: ruleList, existing: tenantRows }),
          );
          expect(changes.every((change) => change.kind === 'insert')).toBe(true);
        }),
      );
    });
  });
});
