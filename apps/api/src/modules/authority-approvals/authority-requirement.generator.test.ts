import { createRuleRegistry, DEMO_AUTHORITY_PACK } from '@pm/rules';
import type { PinoLogger } from 'nestjs-pino';
import { describe, expect, it } from 'vitest';
import {
  FakeEvidence,
  input,
  MemoryStore,
  NOW,
  setup,
  TX,
} from '../../../test/support/authority-generator.js';
import { createStub } from '../../../test/support/create-stub.js';
import { AuthorityRequirementGenerator } from './authority-requirement.generator.js';

describe('AuthorityRequirementGenerator', () => {
  it('inserts_a_numbered_row_for_every_entry_of_the_demo_pack', async () => {
    const { store, generator } = setup();
    const result = await generator.refresh(TX, input());
    expect(result).toEqual({
      inserted: DEMO_AUTHORITY_PACK.rules.length,
      updated: 0,
      withdrawn: 0,
      flagged: 0,
      reinstated: 0,
      rulesInForce: DEMO_AUTHORITY_PACK.rules.length,
      withdrawalSkipped: false,
    });
    expect([...store.rows.values()].map((row) => row.seq).sort((a, b) => a - b)).toEqual(
      Array.from({ length: DEMO_AUTHORITY_PACK.rules.length }, (_, index) => index + 1),
    );
  });

  it('takes_the_project_lock_before_it_reads_or_writes', async () => {
    const { store, generator } = setup();
    await generator.refresh(TX, input());
    expect(store.calls.slice(0, 2)).toEqual(['lock', 'list']);
  });

  it('numbers_rows_in_stage_order', async () => {
    const { store, generator } = setup();
    await generator.refresh(TX, input());
    const inserts = store.calls.filter((call) => call.startsWith('insert:'));
    expect(inserts[0]).toBe('insert:demo_site_registration');
    expect(inserts.at(-1)).toBe('insert:demo_utility_final_connection');
  });

  it('is_idempotent_a_second_run_inserts_and_changes_nothing', async () => {
    const { store, generator } = setup();
    await generator.refresh(TX, input());
    const after = structuredClone([...store.rows.entries()]);
    const second = await generator.refresh(TX, input());
    expect(second).toMatchObject({ inserted: 0, withdrawn: 0, flagged: 0, reinstated: 0 });
    expect([...store.rows.entries()]).toEqual(after);
  });

  it('plans_nothing_when_no_pack_covers_the_jurisdiction_and_reports_zero_rules', async () => {
    const { store, generator } = setup();
    const result = await generator.refresh(
      TX,
      input({ jurisdiction: { level: 'emirate', emirate: 'sharjah' } }),
    );
    expect(result).toEqual({
      inserted: 0,
      updated: 0,
      withdrawn: 0,
      flagged: 0,
      reinstated: 0,
      rulesInForce: 0,
      withdrawalSkipped: false,
    });
    expect(store.rows.size).toBe(0);
  });

  it('logs_counts_and_ids_only', async () => {
    const { logs, generator } = setup();
    await generator.refresh(TX, input());
    expect(Object.keys((logs[0] as object | undefined) ?? {}).sort()).toEqual(
      [
        'flagged',
        'inserted',
        'projectId',
        'reinstated',
        'requirementIds',
        'rulesInForce',
        'tenantId',
        'updated',
        'withdrawalSkipped',
        'withdrawn',
      ].sort(),
    );
  });

  it('refuses_the_demo_pack_in_a_production_registry_and_writes_nothing', async () => {
    const { store, generator } = setup({ context: 'production' });
    await expect(generator.refresh(TX, input())).rejects.toThrow(/unverified/i);
    expect(store.calls).toEqual([]);
  });

  it('passes_the_error_of_a_failed_number_allocation_up_and_stops', async () => {
    const store = new MemoryStore();
    const generator = new AuthorityRequirementGenerator(
      createRuleRegistry({ packs: [DEMO_AUTHORITY_PACK], context: 'non_production' }),
      store,
      { allocateNumber: () => Promise.reject(new Error('PROJECT_CODE_MISSING')) },
      new FakeEvidence(),
      { record: () => Promise.reject(new Error('unused')) },
      () => NOW,
      createStub<Pick<PinoLogger, 'info' | 'warn'>>({}),
    );
    await expect(generator.refresh(TX, input())).rejects.toThrow('PROJECT_CODE_MISSING');
    expect(store.rows.size).toBe(0);
  });
});
