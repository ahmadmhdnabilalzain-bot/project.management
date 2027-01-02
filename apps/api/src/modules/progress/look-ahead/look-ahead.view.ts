import type { LookAheadConstraint, LookAheadItem } from '@pm/contracts';

/** The worst of the constraints decides: one blocked thing blocks the activity. */
export function readinessOf(
  constraints: readonly LookAheadConstraint[],
): LookAheadItem['readiness'] {
  if (constraints.some((item) => item.state === 'blocked')) return 'blocked';
  return constraints.some((item) => item.state === 'at_risk') ? 'at_risk' : 'clear';
}

export type StoredLookAheadItem = Omit<LookAheadItem, 'readiness' | 'status' | 'constraints'> & {
  readonly status: string;
  readonly constraints: unknown;
};

export function toLookAheadItem(row: StoredLookAheadItem): LookAheadItem {
  // Written through the contract only; the column holds what the schema let in.
  const constraints = row.constraints as LookAheadConstraint[];
  return {
    ...row,
    status: row.status as LookAheadItem['status'],
    constraints,
    readiness: readinessOf(constraints),
  };
}
