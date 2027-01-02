import type { clientDecisions } from './decision.schema.js';

export type DecisionRow = typeof clientDecisions.$inferSelect;

/** A decision with the names of the companies on it. */
export interface Decision extends DecisionRow {
  readonly raisedByOrgName: string;
  readonly affectedOrgName: string;
  readonly addressedOrgName: string;
  readonly locationPath: string | null;
}

export interface DecisionCaller {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
}

/** What the policy reads of a decision, or of one about to be created (no `id`). */
export interface DecisionAttributes {
  readonly id?: string;
  readonly ownerOrgId: string;
  readonly createdBy?: string | null;
  readonly disciplineCode: string | null;
  readonly locationPath: string | null;
}

export interface DecisionAccess {
  readonly mayView: (record: DecisionAttributes) => boolean;
  readonly mayCreate: (record: DecisionAttributes) => boolean;
  readonly mayEdit: (record: DecisionAttributes) => boolean;
}
