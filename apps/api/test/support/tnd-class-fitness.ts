/**
 * The membership rule of class TND (docs/design/tender.md 4.2, RULINGS §18), part of the
 * table-class fitness check. A policy of the right name is not enough: it has to guard reads and
 * ask `is_tender_member`.
 */

const TND_POLICY = 'tender_membership';
const MEMBERSHIP_CALL = 'is_tender_member(';

export interface TndPolicy {
  readonly policyname: string;
  readonly permissive: string;
  readonly cmd: string;
  readonly qual: string | null;
  readonly with_check: string | null;
}

const asks = (expression: string | null): boolean => expression?.includes(MEMBERSHIP_CALL) === true;

/** A missing restrictive policy is reported by the class rule; this judges the one that exists. */
export function tndViolations(table: string, policies: readonly TndPolicy[]) {
  const named = policies.filter(
    (policy) => policy.policyname === TND_POLICY && policy.permissive === 'RESTRICTIVE',
  );
  const complete = named.every(
    (policy) =>
      // Reads are governed by SELECT and ALL policies only.
      (policy.cmd === 'SELECT' || policy.cmd === 'ALL') &&
      asks(policy.qual) &&
      // With no WITH CHECK of its own, a policy checks writes with USING.
      (policy.with_check === null || asks(policy.with_check)),
  );
  return complete
    ? []
    : [
        {
          table,
          rule: 'class-restrictive-policy-trivial' as const,
          detail: `"${TND_POLICY}" must cover reads (FOR SELECT or ALL) and call ${MEMBERSHIP_CALL}) in every expression`,
        },
      ];
}
