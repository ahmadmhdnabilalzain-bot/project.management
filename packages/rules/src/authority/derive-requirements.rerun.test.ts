import { describe, expect, it } from 'vitest';
import {
  applyChanges as apply,
  deriveInput as input,
  SOURCE,
  storedRow,
  testRule as rule,
} from './derive-fixtures.js';
import {
  type DeriveInput,
  deriveRequirementChanges,
  type ExistingRequirement,
} from './derive-requirements.js';
import { validEntryV2 } from './fixtures.js';

describe('deriveRequirementChanges reruns (design section 2.4)', () => {
  const ORG = 'org-main-contractor';
  const OTHER = 'org-second-contractor';
  const tall = rule('tall', {
    appliesWhen: [{ attr: 'storeysAboveGround', gte: 4 }],
    obtainedBy: { default: 'main_contractor', allowed: ['main_contractor'] },
  });
  const row = (overrides: Partial<ExistingRequirement> = {}) =>
    storedRow('tall', {
      obtainedByPartyType: 'main_contractor',
      obtainedByAllowed: ['main_contractor'],
      appliesWhen: [{ attr: 'storeysAboveGround', gte: 4 }],
      ...overrides,
    });
  const plan = (
    existing: ExistingRequirement,
    attributes: DeriveInput['attributes'],
    organisations: readonly string[] = [],
  ) =>
    deriveRequirementChanges(
      input({
        rules: [tall],
        attributes,
        organisationsByPartyType: { main_contractor: organisations },
        existing: [existing],
      }),
    );
  const update = (fields: object) => [{ kind: 'update', requirementKey: 'tall', ...fields }];

  it.each([
    ['unanswered', 11, 'applies'],
    ['not_applicable', 11, 'applies'],
    ['applies', 2, 'not_applicable'],
    ['applies', null, 'unanswered'],
  ] as const)('follows_corrected_attributes_from_%s_with_%s_storeys', (from, storeys, to) => {
    expect(plan(row({ applicability: from }), { storeysAboveGround: storeys })).toEqual(
      update({ applicability: to }),
    );
  });

  it('keeps_the_predicates_the_row_was_written_with_when_only_the_pack_changes', () => {
    // A newer pack narrows the predicate to 20 storeys. The row still cites the older pack.
    const narrowed = rule('tall', {
      appliesWhen: [{ attr: 'storeysAboveGround', gte: 20 }],
      obtainedBy: { default: 'main_contractor', allowed: ['main_contractor'] },
    });
    const unchanged = input({
      rules: [narrowed],
      attributes: { storeysAboveGround: 11 },
      existing: [row()],
    });
    expect(deriveRequirementChanges(unchanged)).toEqual([]);
    expect(
      deriveRequirementChanges({ ...unchanged, attributes: { storeysAboveGround: 2 } }),
    ).toEqual(update({ applicability: 'not_applicable' }));
  });

  it('reads_the_status_the_row_was_written_with', () => {
    const conditional = row({
      ruleStatus: 'conditional',
      appliesWhen: [],
      applicability: 'unanswered',
    });
    expect(plan(conditional, { storeysAboveGround: 11 })).toEqual([]);
  });

  it('assigns_a_contractor_appointed_later', () => {
    expect(plan(row(), { storeysAboveGround: 11 }, [ORG])).toEqual(
      update({ obtainedByOrgId: ORG }),
    );
  });

  it.each([
    ['the_organisation_left', []],
    ['a_second_one_joined_so_the_host_must_pick', [ORG, OTHER]],
  ])('unassigns_when_%s', (_case, organisations) => {
    expect(plan(row({ obtainedByOrgId: ORG }), { storeysAboveGround: 11 }, organisations)).toEqual(
      update({ obtainedByOrgId: null }),
    );
  });

  it('never_overwrites_a_persons_answer_or_assignment', () => {
    const answered = row({
      applicability: 'not_applicable',
      applicabilityBy: 'user-1',
      obtainedByOrgId: OTHER,
      obtainedByReason: 'the host picked',
    });
    expect(plan(answered, { storeysAboveGround: 11 }, [ORG])).toEqual([]);
  });

  it('recomputes_only_the_column_no_person_decided', () => {
    const answered = row({ applicability: 'not_applicable', applicabilityBy: 'user-1' });
    expect(plan(answered, { storeysAboveGround: 11 }, [ORG])).toEqual(
      update({ obtainedByOrgId: ORG }),
    );
  });

  it('skips_a_waived_row', () => {
    const waived = row({ decision: 'waived', applicability: 'unanswered' });
    expect(plan(waived, { storeysAboveGround: 11 }, [ORG])).toEqual([]);
  });

  it('reinstates_and_recomputes_a_row_that_returns', () => {
    const gone = row({ decision: 'withdrawn', applicability: 'unanswered' });
    expect(plan(gone, { storeysAboveGround: 11 })).toEqual([
      { kind: 'reinstate', requirementKey: 'tall' },
      ...update({ applicability: 'applies' }),
    ]);
  });

  it('plans_nothing_on_a_second_run_with_no_change', () => {
    const first = input({
      rules: [tall],
      attributes: { storeysAboveGround: 11 },
      organisationsByPartyType: { main_contractor: [ORG] },
      existing: [row({ applicability: 'unanswered' })],
    });
    const after = apply(first.existing, deriveRequirementChanges(first));
    expect(deriveRequirementChanges({ ...first, existing: after })).toEqual([]);
  });
});

describe('deriveRequirementChanges with no rules in force', () => {
  it('withdraws_and_flags_nothing', () => {
    const existing = [storedRow('plain'), storedRow('with_evidence', { hasEvidence: true })];
    expect(deriveRequirementChanges(input({ rules: [], existing }))).toEqual([]);
  });
});

describe('a rerun over a version 2 entry that asks a question', () => {
  it('does_not_answer_the_question_for_the_host_once_the_predicates_hold', () => {
    const asked = {
      status: 'conditional' as const,
      appliesWhen: [{ attr: 'storeysAboveGround' as const, gte: 4 }],
    };
    const entry = validEntryV2({ ...asked, question: 'Is a tower crane used?' });
    const changes = deriveRequirementChanges(
      input({
        rules: [{ ...rule('tall'), entry }],
        attributes: { storeysAboveGround: 11 },
        existing: [
          storedRow('tall', {
            ruleStatus: 'conditional',
            appliesWhen: asked.appliesWhen,
            applicability: 'unanswered',
          }),
        ],
      }),
    );
    expect(changes.filter((change) => change.kind === 'update' && change.applicability)).toEqual(
      [],
    );
  });
});

describe('what a row copies from its rule (M12-2a)', () => {
  const entry = rule('tall', {
    obtainedBy: { default: 'main_contractor', allowed: ['main_contractor', 'lead_consultant'] },
  });
  const current = (overrides: Partial<ExistingRequirement> = {}) =>
    storedRow('tall', {
      obtainedByPartyType: 'main_contractor',
      source: SOURCE,
      obtainedByAllowed: ['main_contractor', 'lead_consultant'],
      ...overrides,
    });
  const plan = (existing: ExistingRequirement) =>
    deriveRequirementChanges(input({ rules: [entry], existing: [existing] }));
  const recopy = {
    kind: 'recopy',
    requirementKey: 'tall',
    source: SOURCE,
    obtainedByAllowed: ['main_contractor', 'lead_consultant'],
  };

  it.each([
    ['a source that was verified and no longer is', { source: { ...SOURCE, verified: true } }],
    ['another title', { source: { ...SOURCE, title: 'An older title' } }],
    ['another address', { source: { ...SOURCE, url: 'https://example.ae/old' } }],
    ['no source at all', { source: null }],
    ['other companies it may be given to', { obtainedByAllowed: ['main_contractor'] as const }],
  ])('follows the rule in force after %s', (_case, stale) => {
    expect(plan(current(stale))).toEqual([recopy]);
  });

  it('follows it on a waived row too, whose decision it leaves alone', () => {
    const waived = current({ decision: 'waived', source: { ...SOURCE, verified: true } });
    expect(plan(waived)).toEqual([recopy]);
  });

  it('plans nothing when the copy is current', () => {
    expect(plan(current())).toEqual([]);
  });
});
