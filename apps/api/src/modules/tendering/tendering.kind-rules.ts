import type { PartyType } from '@pm/contracts';
import type { ProjectStage } from '@pm/policy';
import type { TenderKind } from './tendering.model.js';

interface KindRules {
  /** The party type that drafts and runs a tender of this kind (L-061, tender design 4.2). */
  readonly runner: PartyType;
  /**
   * The stages that accept writes, narrower than the stage gate of the resource. `null` leaves the
   * gate alone to decide.
   */
  readonly stages: readonly ProjectStage[] | null;
}

/** A main contract is tendered before it is awarded (tender design 2.3). */
export const KIND_RULES: Readonly<Record<TenderKind, KindRules>> = {
  main_contract: { runner: 'lead_consultant', stages: ['design', 'tender'] },
  mep_contract: { runner: 'lead_consultant', stages: null },
  subcontract: { runner: 'main_contractor', stages: null },
};
