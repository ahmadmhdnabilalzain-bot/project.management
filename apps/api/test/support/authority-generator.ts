import { createRuleRegistry, DEMO_AUTHORITY_PACK, type Jurisdiction } from '@pm/rules';
import type { PinoLogger } from 'nestjs-pino';
import {
  AuthorityRequirementGenerator,
  type RefreshRequirementsInput,
} from '../../src/modules/authority-approvals/authority-requirement.generator.js';
import type {
  InsertRequirement,
  RequirementRowCopy,
  RequirementRowUpdate,
  RequirementState,
  RowChange,
  RequirementStore,
  StoredRequirement,
} from '../../src/modules/authority-approvals/authority-requirement.repository.js';
import { RequirementEvidenceProbe } from '../../src/modules/authority-approvals/requirement-evidence.js';
import type { AuditEventInput } from '../../src/platform/audit/audit-event.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import type { RecordNumber } from '../../src/platform/numbering/record-number.js';
import { createStub } from './create-stub.js';

export const DUBAI: Jurisdiction = { level: 'emirate', emirate: 'dubai' };
export const TENANT = '11111111-1111-4111-8111-111111111111';
export const PROJECT = '22222222-2222-4222-8222-222222222222';
export const TX = createStub<TenantTransaction>({});
export const NOW = new Date('2026-12-07T08:00:00Z');

export const idOf = (key: string): string => `id-${key}`;

export const stateOf = (row: StoredRequirement): RequirementState => ({
  decision: row.decision,
  ruleWithdrawnOn: row.ruleWithdrawnOn,
  applicability: row.applicability,
  obtainedByOrgId: row.obtainedByOrgId,
});

/** An in-memory store that records every call, so a test sees what the generator asked for. */
export class MemoryStore implements RequirementStore {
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
  insert(_tx: TenantTransaction, input: InsertRequirement): Promise<string> {
    this.calls.push(`insert:${input.row.requirementKey}`);
    this.rows.set(input.row.requirementKey, {
      requirementKey: input.row.requirementKey,
      origin: 'rule_pack',
      decision: 'open',
      ruleWithdrawnOn: null,
      ruleStatus: input.row.ruleStatus,
      appliesWhen: input.row.appliesWhen,
      applicability: input.row.applicability,
      applicabilityBy: null,
      obtainedByPartyType: input.row.obtainedByPartyType,
      obtainedByOrgId: input.row.obtainedByOrgId,
      obtainedByReason: null,
      source: input.row.source,
      obtainedByAllowed: input.row.obtainedByAllowed,
      ref: input.ref,
      seq: input.seq,
    });
    return Promise.resolve(idOf(input.row.requirementKey));
  }
  update(
    _tx: TenantTransaction,
    _project: string,
    { requirementKey, ...set }: RequirementRowUpdate,
  ): Promise<readonly RowChange[]> {
    return Promise.resolve([this.patch(requirementKey, set)]);
  }
  recopy(
    _tx: TenantTransaction,
    _project: string,
    { requirementKey, ...copy }: RequirementRowCopy,
  ): Promise<readonly RowChange[]> {
    return Promise.resolve([this.patch(requirementKey, copy)]);
  }
  withdraw(
    _tx: TenantTransaction,
    _project: string,
    keys: readonly string[],
  ): Promise<readonly RowChange[]> {
    return Promise.resolve(keys.map((key) => this.patch(key, { decision: 'withdrawn' })));
  }
  flagWithdrawn(
    _tx: TenantTransaction,
    _project: string,
    keys: readonly string[],
    on: string,
  ): Promise<readonly RowChange[]> {
    return Promise.resolve(keys.map((key) => this.patch(key, { ruleWithdrawnOn: on })));
  }
  reinstate(
    _tx: TenantTransaction,
    _project: string,
    keys: readonly string[],
  ): Promise<readonly RowChange[]> {
    return Promise.resolve(
      keys.map((key) => this.patch(key, { decision: 'open', ruleWithdrawnOn: null })),
    );
  }
  seed(key: string, overrides: Partial<StoredRequirement> = {}): void {
    this.rows.set(key, {
      requirementKey: key,
      origin: 'rule_pack',
      decision: 'open',
      ruleWithdrawnOn: null,
      ruleStatus: 'required',
      appliesWhen: [],
      applicability: 'applies',
      applicabilityBy: null,
      obtainedByPartyType: 'lead_consultant',
      obtainedByOrgId: null,
      obtainedByReason: null,
      source: null,
      obtainedByAllowed: [],
      ref: 'r',
      seq: 1,
      ...overrides,
    });
  }
  private patch(key: string, change: Partial<StoredRequirement>): RowChange {
    const row = this.rows.get(key);
    if (row === undefined) throw new Error(`no row ${key}`);
    const next = { ...row, ...change };
    this.rows.set(key, next);
    return { id: idOf(key), before: stateOf(row), after: stateOf(next) };
  }
}

export class FakeEvidence extends RequirementEvidenceProbe {
  constructor(private readonly keys: readonly string[] = []) {
    super();
  }
  requirementKeysWithEvidence(): Promise<ReadonlySet<string>> {
    return Promise.resolve(new Set(this.keys));
  }
}

export function setup(
  options: {
    packs?: readonly unknown[];
    evidence?: readonly string[];
    context?: 'production' | 'non_production';
  } = {},
) {
  const store = new MemoryStore();
  const logs: unknown[] = [];
  const warnings: unknown[] = [];
  const audited: AuditEventInput[] = [];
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
    {
      record: (_tx, event) => {
        audited.push(event);
        return Promise.resolve({ seq: audited.length, hash: '' });
      },
    },
    () => NOW,
    createStub<Pick<PinoLogger, 'info' | 'warn'>>({
      info: (fields: unknown) => logs.push(fields),
      warn: (fields: unknown) => warnings.push(fields),
    }),
  );
  return { store, logs, warnings, audited, generator };
}

export const input = (
  overrides: Partial<RefreshRequirementsInput> = {},
): RefreshRequirementsInput => ({
  tenantId: TENANT,
  projectId: PROJECT,
  jurisdiction: DUBAI,
  attributes: { buildingClass: 'non_villa', storeysAboveGround: 11, basementLevels: 2 },
  organisationsByPartyType: {},
  ...overrides,
});
