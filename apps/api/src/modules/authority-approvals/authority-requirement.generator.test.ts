import { createRuleRegistry, DEMO_AUTHORITY_PACK, type Jurisdiction } from '@pm/rules';
import type { PinoLogger } from 'nestjs-pino';
import { describe, expect, it } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { RecordNumber } from '../../platform/numbering/record-number.js';
import {
  AuthorityRequirementGenerator,
  type RefreshRequirementsInput,
} from './authority-requirement.generator.js';
import type {
  InsertRequirement,
  RequirementStore,
  StoredRequirement,
} from './authority-requirement.repository.js';
import { RequirementEvidenceProbe } from './requirement-evidence.js';

const DUBAI: Jurisdiction = { level: 'emirate', emirate: 'dubai' };
const TENANT = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const TX = createStub<TenantTransaction>({});
const NOW = new Date('2026-12-07T08:00:00Z');

/** An in-memory store that records every call, so a test sees what the generator asked for. */
class MemoryStore implements RequirementStore {
  readonly rows = new Map<string, StoredRequirement & { ref: string; seq: number }>();
  readonly calls: string[] = [];
  readonly flags = new Map<string, string>();

  lockProject(): Promise<void> {
    this.calls.push('lock');
    return Promise.resolve();
  }
  list(): Promise<readonly StoredRequirement[]> {
    this.calls.push('list');
    return Promise.resolve([...this.rows.values()]);
  }
  insert(_tx: TenantTransaction, input: InsertRequirement): Promise<void> {
    this.calls.push(`insert:${input.row.requirementKey}`);
    this.rows.set(input.row.requirementKey, {
      requirementKey: input.row.requirementKey,
      origin: 'rule_pack',
      decision: 'open',
      ruleWithdrawnOn: null,
      ref: input.ref,
      seq: input.seq,
    });
    return Promise.resolve();
  }
  withdraw(_tx: TenantTransaction, _project: string, keys: readonly string[]): Promise<void> {
    for (const key of keys) this.patch(key, { decision: 'withdrawn' });
    return Promise.resolve();
  }
  flagWithdrawn(
    _tx: TenantTransaction,
    _project: string,
    keys: readonly string[],
    on: string,
  ): Promise<void> {
    for (const key of keys) this.patch(key, { ruleWithdrawnOn: on });
    return Promise.resolve();
  }
  reinstate(_tx: TenantTransaction, _project: string, keys: readonly string[]): Promise<void> {
    for (const key of keys) this.patch(key, { decision: 'open', ruleWithdrawnOn: null });
    return Promise.resolve();
  }
  private patch(key: string, change: Partial<StoredRequirement>): void {
    const row = this.rows.get(key);
    if (row === undefined) throw new Error(`no row ${key}`);
    this.rows.set(key, { ...row, ...change });
  }
}

class FakeEvidence extends RequirementEvidenceProbe {
  constructor(private readonly keys: readonly string[] = []) {
    super();
  }
  requirementKeysWithEvidence(): Promise<ReadonlySet<string>> {
    return Promise.resolve(new Set(this.keys));
  }
}

function setup(
  options: {
    packs?: readonly unknown[];
    evidence?: readonly string[];
    context?: 'production' | 'non_production';
  } = {},
) {
  const store = new MemoryStore();
  const logs: unknown[] = [];
  let counter = 0;
  const numbering = {
    allocateNumber: (): Promise<RecordNumber> => {
      counter += 1;
      return Promise.resolve({
        value: counter,
        formatted: `ARQ-DEMO-${String(counter).padStart(4, '0')}`,
      });
    },
  };
  const registry = createRuleRegistry({
    packs: options.packs ?? [DEMO_AUTHORITY_PACK],
    context: options.context ?? 'non_production',
  });
  const generator = new AuthorityRequirementGenerator(
    registry,
    store,
    numbering,
    new FakeEvidence(options.evidence),
    () => NOW,
    createStub<Pick<PinoLogger, 'info'>>({ info: (fields: unknown) => logs.push(fields) }),
  );
  return { store, logs, generator };
}

const input = (overrides: Partial<RefreshRequirementsInput> = {}): RefreshRequirementsInput => ({
  tenantId: TENANT,
  projectId: PROJECT,
  jurisdiction: DUBAI,
  attributes: { buildingClass: 'non_villa', storeysAboveGround: 11, basementLevels: 2 },
  organisationsByPartyType: {},
  ...overrides,
});

describe('AuthorityRequirementGenerator', () => {
  it('inserts_a_numbered_row_for_every_entry_of_the_demo_pack', async () => {
    const { store, generator } = setup();
    const result = await generator.refresh(TX, input());
    expect(result).toEqual({
      inserted: DEMO_AUTHORITY_PACK.rules.length,
      withdrawn: 0,
      flagged: 0,
      reinstated: 0,
      rulesInForce: DEMO_AUTHORITY_PACK.rules.length,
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
      withdrawn: 0,
      flagged: 0,
      reinstated: 0,
      rulesInForce: 0,
    });
    expect(store.rows.size).toBe(0);
  });

  it('withdraws_a_row_whose_entry_left_the_pack_and_flags_one_with_evidence', async () => {
    const { store, generator } = setup({ packs: [], evidence: ['gone_with_evidence'] });
    for (const key of ['gone_plain', 'gone_with_evidence']) {
      store.rows.set(key, {
        requirementKey: key,
        origin: 'rule_pack',
        decision: 'open',
        ruleWithdrawnOn: null,
        ref: 'r',
        seq: 1,
      });
    }
    const result = await generator.refresh(TX, input());
    expect(result).toMatchObject({ withdrawn: 1, flagged: 1 });
    expect(store.rows.get('gone_plain')?.decision).toBe('withdrawn');
    expect(store.rows.get('gone_with_evidence')).toMatchObject({
      decision: 'open',
      ruleWithdrawnOn: '2026-12-07',
    });
  });

  it('reads_the_day_in_asia_dubai_not_utc', async () => {
    const { store } = setup({ packs: [], evidence: ['gone'] });
    store.rows.set('gone', {
      requirementKey: 'gone',
      origin: 'rule_pack',
      decision: 'open',
      ruleWithdrawnOn: null,
      ref: 'r',
      seq: 1,
    });
    // 21:00 UTC on 7 December is already 8 December in Dubai (UTC+4).
    const late = new AuthorityRequirementGenerator(
      createRuleRegistry({ packs: [], context: 'non_production' }),
      store,
      { allocateNumber: () => Promise.reject(new Error('unused')) },
      new FakeEvidence(['gone']),
      () => new Date('2026-12-07T21:00:00Z'),
      createStub<Pick<PinoLogger, 'info'>>({ info: () => undefined }),
    );
    await late.refresh(TX, input());
    expect(store.rows.get('gone')?.ruleWithdrawnOn).toBe('2026-12-08');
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
        'rulesInForce',
        'tenantId',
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
      () => NOW,
      createStub<Pick<PinoLogger, 'info'>>({ info: () => undefined }),
    );
    await expect(generator.refresh(TX, input())).rejects.toThrow('PROJECT_CODE_MISSING');
    expect(store.rows.size).toBe(0);
  });
});
