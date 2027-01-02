import type { clientDecisions } from './decision.schema.js';

export type DecisionRow = typeof clientDecisions.$inferSelect;

/** A decision with the names of the companies on it. */
export interface Decision extends DecisionRow {
  readonly raisedByOrgName: string;
  readonly affectedOrgName: string;
  readonly addressedOrgName: string;
  readonly locationPath: string | null;
  /** Where the location of the version last sent stands in the tree today. */
  readonly sentLocationPath: string | null;
  /** Set when the fields are those last sent, not those the record holds now. */
  readonly readsSentVersion?: boolean;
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
  readonly organisationId: string;
  /** The rights of the company that asks, each on its own decision. */
  readonly maySubmit: (record: DecisionAttributes) => boolean;
  readonly mayWithdraw: (record: DecisionAttributes) => boolean;
  /** A new decision in the place of an old one of the caller's company. */
  readonly maySupersede: (record: DecisionAttributes) => boolean;
  /** The right to answer. Whether the caller's company is the one asked is checked apart. */
  readonly mayAnswer: (record: DecisionAttributes) => boolean;
}
