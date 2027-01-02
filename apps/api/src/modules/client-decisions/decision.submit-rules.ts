/** What must hold before a decision goes to the owner (design §3.4). No database here. */
import { MAX_DECISION_OPTIONS } from '@pm/contracts';
import { addresseeNotOwnerSide, incomplete, optionsRequired } from './decision.errors.js';
import type { Decision } from './decision.model.js';

/** The parts that speak for the owner. */
export const OWNER_SIDE: ReadonlySet<string> = new Set(['developer', 'pmc']);

export interface SubmitFacts {
  readonly decision: Decision;
  readonly options: readonly { readonly labelEn: string | null; readonly labelAr: string | null }[];
  readonly addresseeParts: readonly { readonly partyType: string }[];
}

export function assertSubmittable({ decision, options, addresseeParts }: SubmitFacts): void {
  const present = [decision.description, decision.lateEffectText].every((text) => text?.trim());
  if (!present || decision.effectAreas.length === 0) throw incomplete();
  if (!addresseeParts.some((part) => OWNER_SIDE.has(part.partyType))) {
    throw addresseeNotOwnerSide();
  }
  const named = options.every((option) => (option.labelEn ?? option.labelAr ?? '').trim() !== '');
  const count = options.length;
  const valid =
    decision.responseKind === 'choice'
      ? count >= 2 && count <= MAX_DECISION_OPTIONS && named
      : count === 0;
  if (!valid) throw optionsRequired();
}
