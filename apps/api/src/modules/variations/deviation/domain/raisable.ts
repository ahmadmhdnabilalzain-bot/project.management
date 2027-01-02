/**
 * Who may raise which kind (design §4.2a, §5.4): the consultant and the contractor any finding; the
 * owner's side and the subcontractors only a mismatch with an approved sample.
 */
import { RAISABLE_DEVIATION_KINDS, type RaisableDeviationKind } from '@pm/contracts';
import type { Principal } from '@pm/policy';

/** Consultant-class types that work for the owner. */
const OWNER_SIDE_TYPES: ReadonlySet<string> = new Set(['pmc', 'cost_consultant']);
const MISMATCH_ONLY: readonly RaisableDeviationKind[] = ['sample_mismatch'];

export function raisableKinds({
  partyType,
  partyTypeId,
}: Pick<Principal, 'partyType' | 'partyTypeId'>): readonly RaisableDeviationKind[] {
  if (partyType === 'contractor') return RAISABLE_DEVIATION_KINDS;
  const designs = partyType === 'consultant' && !OWNER_SIDE_TYPES.has(partyTypeId ?? '');
  return designs ? RAISABLE_DEVIATION_KINDS : MISMATCH_ONLY;
}
