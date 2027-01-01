import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  deriveRequirementChanges,
  type ExistingRequirement,
  type RuleRequirement,
} from './derive-requirements.js';
import {
  applyChanges as apply,
  deriveInput as input,
  PIN,
  SOURCE,
  storedRow,
  testRule as rule,
  TODAY,
} from './derive-fixtures.js';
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
        source: SOURCE,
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
      input({ rules: [rule('a')], existing: [storedRow('a', { hasEvidence: true })] }),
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
    /** Another entry stays in force: with none at all, nothing is withdrawn. */
    const leaving = (...existing: ExistingRequirement[]) =>
      deriveRequirementChanges(
        input({ rules: [rule('kept')], existing: [storedRow('kept'), ...existing] }),
      );

    it('withdraws_the_row_when_no_evidence_exists', () => {
      expect(leaving(storedRow('old'))).toEqual([{ kind: 'withdraw', requirementKey: 'old' }]);
    });
    it('flags_the_row_with_the_day_when_evidence_exists', () => {
      expect(leaving(storedRow('old', { hasEvidence: true }))).toEqual([
        { kind: 'flag_withdrawn', requirementKey: 'old', on: TODAY },
      ]);
    });
    it('flags_rather_than_withdraws_a_waived_row', () => {
      expect(leaving(storedRow('old', { decision: 'waived' }))).toEqual([
        { kind: 'flag_withdrawn', requirementKey: 'old', on: TODAY },
      ]);
    });
    it('does_not_touch_a_row_a_tenant_added', () => {
      expect(leaving(storedRow('tenant_x', { origin: 'tenant' }))).toEqual([]);
    });
    it('does_not_repeat_a_withdrawal_or_a_flag', () => {
      const existing = [
        storedRow('a', { decision: 'withdrawn' }),
        storedRow('b', { hasEvidence: true, ruleWithdrawnOn: '2026-11-01' }),
      ];
      expect(leaving(...existing)).toEqual([]);
    });
    it('reinstates_a_row_whose_entry_is_back', () => {
      const existing = [
        storedRow('a', { decision: 'withdrawn' }),
        storedRow('b', { ruleWithdrawnOn: '2026-11-01' }),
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
        rows.map(([slug, hasEvidence, decision]) => storedRow(slug, { hasEvidence, decision })),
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
