import type { RequirementChangeKind } from '@pm/contracts';
import type { PatchRequirement } from './staff-documents.contract.js';
import type { documentRequirements } from './staff-documents.schema.js';

type RequirementRow = typeof documentRequirements.$inferSelect;

/** What a write changes about who must hold what. Null: nothing a status depends on. */
export function changeKindOf(
  before: RequirementRow,
  after: RequirementRow,
): RequirementChangeKind | null {
  if (before.active !== after.active) return after.active ? 'added' : 'deactivated';
  // A change to a deactivated row touches nobody.
  if (!after.active) return null;
  if (
    before.emirateProfile !== after.emirateProfile ||
    before.appliesToRegime !== after.appliesToRegime
  ) {
    return 'scope_changed';
  }
  return before.severity === after.severity ? null : 'severity_changed';
}

/** False when the patch repeats what is stored: nothing to write, audit or announce. */
export function differs(row: RequirementRow, patch: PatchRequirement): boolean {
  return Object.entries(patch).some(
    ([key, value]) => value !== undefined && row[key as keyof PatchRequirement] !== value,
  );
}
