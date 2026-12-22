import { createRuleRegistry, DEMO_AUTHORITY_PACK } from '@pm/rules';
import type { PinoLogger } from 'nestjs-pino';
import { describe, expect, it } from 'vitest';
import {
  DUBAI,
  FakeEvidence,
  input,
  PROJECT,
  setup,
  TENANT,
  TX,
} from '../../../test/support/authority-generator.js';
import { createStub } from '../../../test/support/create-stub.js';
import { AuthorityRequirementGenerator } from './authority-requirement.generator.js';

describe('AuthorityRequirementGenerator on a rerun', () => {
  it('withdraws_a_row_whose_entry_left_the_pack_and_flags_one_with_evidence', async () => {
    const { store, generator } = setup({ evidence: ['gone_with_evidence'] });
    store.seed('gone_plain');
    store.seed('gone_with_evidence');
    const result = await generator.refresh(TX, input());
    expect(result).toMatchObject({ withdrawn: 1, flagged: 1, withdrawalSkipped: false });
    expect(store.rows.get('gone_plain')?.decision).toBe('withdrawn');
    expect(store.rows.get('gone_with_evidence')).toMatchObject({
      decision: 'open',
      ruleWithdrawnOn: '2026-12-07',
    });
  });

  it.each([
    ['another_jurisdiction', {}, { level: 'emirate', emirate: 'sharjah' } as const],
    ['an_empty_registry', { packs: [], context: 'production' as const }, DUBAI],
  ])(
    'keeps_every_row_and_says_so_with_no_rules_in_force_for_%s',
    async (_case, options, jurisdiction) => {
      const { store, generator, warnings, audited } = setup(options);
      store.seed('kept');
      const before = structuredClone([...store.rows.entries()]);
      const result = await generator.refresh(TX, input({ jurisdiction }));
      expect(result).toMatchObject({
        withdrawn: 0,
        flagged: 0,
        rulesInForce: 0,
        withdrawalSkipped: true,
      });
      expect([...store.rows.entries()]).toEqual(before);
      expect(warnings).toEqual([{ tenantId: TENANT, projectId: PROJECT, keptRows: 1 }]);
      expect(audited).toEqual([]);
    },
  );

  it('reads_the_day_in_asia_dubai_not_utc', async () => {
    const { store } = setup();
    store.seed('gone');
    // 21:00 UTC on 7 December is already 8 December in Dubai (UTC+4).
    let counter = 0;
    const late = new AuthorityRequirementGenerator(
      createRuleRegistry({ packs: [DEMO_AUTHORITY_PACK], context: 'non_production' }),
      store,
      { allocateNumber: () => Promise.resolve({ value: ++counter, formatted: String(counter) }) },
      new FakeEvidence(['gone']),
      { record: () => Promise.resolve({ seq: 1, hash: '' }) },
      () => new Date('2026-12-07T21:00:00Z'),
      createStub<Pick<PinoLogger, 'info' | 'warn'>>({ info: () => undefined }),
    );
    await late.refresh(TX, input());
    expect(store.rows.get('gone')?.ruleWithdrawnOn).toBe('2026-12-08');
  });

  it('follows_corrected_attributes_and_a_contractor_appointed_later', async () => {
    const { store, generator } = setup();
    await generator.refresh(TX, input({ attributes: {} }));
    const result = await generator.refresh(
      TX,
      input({ organisationsByPartyType: { main_contractor: ['org-1'] } }),
    );
    expect(result.updated).toBeGreaterThan(0);
    const contractorRows = [...store.rows.values()].filter(
      (row) => row.obtainedByPartyType === 'main_contractor',
    );
    expect(contractorRows.every((row) => row.obtainedByOrgId === 'org-1')).toBe(true);
    const third = await generator.refresh(
      TX,
      input({ organisationsByPartyType: { main_contractor: ['org-1'] } }),
    );
    expect(third).toMatchObject({ inserted: 0, updated: 0 });
  });

  it('writes_one_audit_event_with_the_counts_and_ids_of_what_changed', async () => {
    const { store, generator, audited } = setup();
    store.seed('gone');
    store.seed('demo_site_registration', { decision: 'withdrawn', applicability: 'unanswered' });
    await generator.refresh(TX, input());
    expect(audited.find((event) => event.recordType === 'project')).toMatchObject({
      actorType: 'system',
      action: 'authority_requirement.generated',
      recordType: 'project',
      recordId: PROJECT,
      after: {
        inserted: DEMO_AUTHORITY_PACK.rules.length - 1,
        updated: 1,
        withdrawn: 1,
        flagged: 0,
        reinstated: 1,
        requirementIds: {
          updated: ['id-demo_site_registration'],
          withdrawn: ['id-gone'],
          flagged: [],
          reinstated: ['id-demo_site_registration'],
        },
      },
    });
  });

  it('writes_one_audit_event_per_changed_row_with_its_state_before_and_after', async () => {
    const { store, generator, audited } = setup();
    store.seed('gone');
    store.seed('demo_site_registration', { decision: 'withdrawn', applicability: 'unanswered' });
    await generator.refresh(TX, input());
    const rows = audited.filter((event) => event.recordType === 'authority_requirement');
    // Every insert, the withdrawal, and one event for the row that was reinstated and recomputed.
    expect(rows).toHaveLength(DEMO_AUTHORITY_PACK.rules.length + 1);
    expect(audited).toHaveLength(rows.length + 1);
    const eventOf = (key: string) => rows.filter((event) => event.recordId === `id-${key}`);
    expect(eventOf('gone')).toHaveLength(1);
    expect(eventOf('gone')[0]).toMatchObject({
      action: 'authority_requirement.generated',
      actorType: 'system',
      before: { decision: 'open' },
      after: { decision: 'withdrawn' },
    });
    expect(eventOf('demo_site_registration')).toHaveLength(1);
    expect(eventOf('demo_site_registration')[0]).toMatchObject({
      before: { decision: 'withdrawn', applicability: 'unanswered' },
      after: { decision: 'open', applicability: 'applies' },
    });
    const inserted = eventOf('demo_utility_final_connection');
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).not.toHaveProperty('before');
    expect(inserted[0]).toHaveProperty('after.decision', 'open');
  });

  it('writes_no_audit_event_when_nothing_changed', async () => {
    const { generator, audited } = setup();
    await generator.refresh(TX, input());
    const afterFirst = audited.length;
    await generator.refresh(TX, input());
    expect(audited).toHaveLength(afterFirst);
  });
});
