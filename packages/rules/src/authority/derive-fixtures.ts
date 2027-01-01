import {
  type DeriveInput,
  type ExistingRequirement,
  type RequirementChange,
  type RuleRequirement,
} from './derive-requirements.js';
import { validEntry } from './fixtures.js';
import type { RequirementEntryV1 } from './requirement-entry.js';

export const PIN = {
  packId: 'demo-test',
  packVersion: '1.0.0',
  packContentHash: `sha256:${'a'.repeat(64)}`,
};
export const TODAY = '2026-12-07';

export const SOURCE = { title: 'A source', url: 'https://example.ae/rule', verified: false };

export const testRule = (
  slug: string,
  overrides: Partial<RequirementEntryV1> = {},
): RuleRequirement => ({
  slug,
  entry: validEntry(overrides),
  pin: PIN,
  source: SOURCE,
});

export const deriveInput = (overrides: Partial<DeriveInput> = {}): DeriveInput => ({
  rules: [],
  attributes: {},
  organisationsByPartyType: {},
  existing: [],
  today: TODAY,
  ...overrides,
});

/** A stored rule-pack row as the generator first wrote it: no person has answered anything. */
export const storedRow = (
  requirementKey: string,
  overrides: Partial<ExistingRequirement> = {},
): ExistingRequirement => ({
  requirementKey,
  origin: 'rule_pack',
  decision: 'open',
  hasEvidence: false,
  ruleWithdrawnOn: null,
  ruleStatus: 'required',
  appliesWhen: [],
  applicability: 'applies',
  applicabilityBy: null,
  obtainedByPartyType: 'lead_consultant',
  obtainedByOrgId: null,
  obtainedByReason: null,
  source: SOURCE,
  // As `validEntry` allows, so a stored row is a current copy unless a test says otherwise.
  obtainedByAllowed: validEntry({}).obtainedBy.allowed,
  ...overrides,
});

/** Applies a plan to the existing rows, the way the repository will, so a second run can be compared. */
export function applyChanges(
  existing: readonly ExistingRequirement[],
  changes: readonly RequirementChange[],
): ExistingRequirement[] {
  const rows = new Map(existing.map((row) => [row.requirementKey, row]));
  for (const change of changes) {
    if (change.kind === 'insert') {
      const { row } = change;
      rows.set(
        row.requirementKey,
        storedRow(row.requirementKey, {
          ruleStatus: row.ruleStatus,
          appliesWhen: row.appliesWhen,
          applicability: row.applicability,
          obtainedByPartyType: row.obtainedByPartyType,
          obtainedByOrgId: row.obtainedByOrgId,
          source: row.source,
          obtainedByAllowed: row.obtainedByAllowed,
        }),
      );
      continue;
    }
    const row = rows.get(change.requirementKey);
    if (row === undefined) throw new Error('The plan names a row that does not exist.');
    if (change.kind === 'recopy') {
      const { source, obtainedByAllowed } = change;
      rows.set(row.requirementKey, { ...row, source, obtainedByAllowed });
    }
    if (change.kind === 'update') {
      rows.set(row.requirementKey, {
        ...row,
        ...(change.applicability === undefined ? {} : { applicability: change.applicability }),
        ...(change.obtainedByOrgId === undefined
          ? {}
          : { obtainedByOrgId: change.obtainedByOrgId }),
      });
    }
    if (change.kind === 'withdraw') rows.set(row.requirementKey, { ...row, decision: 'withdrawn' });
    if (change.kind === 'flag_withdrawn')
      rows.set(row.requirementKey, { ...row, ruleWithdrawnOn: change.on });
    if (change.kind === 'reinstate')
      rows.set(row.requirementKey, { ...row, decision: 'open', ruleWithdrawnOn: null });
  }
  return [...rows.values()];
}
