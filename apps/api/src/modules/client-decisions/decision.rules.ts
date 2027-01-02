/** What a draft must satisfy, and how a request's fields become columns. No database here. */
import type { UpdateDecisionRequest } from '@pm/contracts';
import type { clientDecisions } from './decision.schema.js';
import { dueReasonRequired, invalidField } from './decision.errors.js';
import type { Decision } from './decision.model.js';

type Changes = Partial<typeof clientDecisions.$inferInsert>;

/** Parties that may only name themselves or their own subcontractors as the one affected. */
export const CONTRACTING_PARTIES: ReadonlySet<string> = new Set([
  'main_contractor',
  'enabling_contractor',
  'nominated_subcontractor',
  'domestic_subcontractor',
]);

/** The draft as it would be stored, checked as one: a change is judged with what it leaves. */
export interface Draft {
  readonly titleEn: string | null;
  readonly titleAr: string | null;
  readonly sourceKind: string;
  readonly sourceRefId: string | null;
  readonly affectedOrgId: string;
  readonly addressedOrgId: string;
  readonly criticalToHandover: boolean;
  readonly slipDaysPerDayLate: number;
  readonly dueReasonCode: string | null;
  readonly dueBasis: string;
}

/**
 * Once sent, the companies asked and affected hold grants on the decision. Naming others would
 * leave the former ones reading it, so a new request is raised instead.
 */
export function assertSameCompanies(
  sent: Pick<Decision, 'ref' | 'affectedOrgId' | 'addressedOrgId'>,
  draft: Pick<Draft, 'affectedOrgId' | 'addressedOrgId'>,
): void {
  if (sent.ref === null) return;
  if (sent.affectedOrgId !== draft.affectedOrgId || sent.addressedOrgId !== draft.addressedOrgId) {
    throw invalidField('The companies of a sent decision stay. Withdraw it and raise a new one.');
  }
}

export function assertDraft(draft: Draft): void {
  if (!draft.titleEn && !draft.titleAr) throw invalidField('Give the decision a title.');
  if (draft.sourceKind !== 'manual' && draft.sourceRefId === null) {
    throw invalidField('Name the record the decision comes from.');
  }
  if (draft.sourceKind === 'manual' && draft.sourceRefId !== null) {
    throw invalidField('A decision raised by hand has no source record.');
  }
  if (draft.addressedOrgId === draft.affectedOrgId) {
    throw invalidField('A company cannot be asked about its own work.');
  }
  if (!draft.criticalToHandover && draft.slipDaysPerDayLate > 0) {
    throw invalidField('Slip days apply only to a decision that is critical to handover.');
  }
  if (draft.dueBasis === 'manual' && draft.dueReasonCode === null) throw dueReasonRequired();
}

export const snapshot = (decision: Decision) => ({
  status: decision.status,
  category: decision.category,
  addressedOrgId: decision.addressedOrgId,
  affectedOrgId: decision.affectedOrgId,
  dueOn: decision.dueOn,
  rowVersion: decision.rowVersion,
});

/** A field left out keeps what is stored; `null` empties it. */
export const keptOr = <T>(given: T | undefined, stored: T): T =>
  given === undefined ? stored : given;

/** Only the fields the request named, under their column names. */
export function columnsOf(input: UpdateDecisionRequest): Changes {
  // The due date is set apart, with what it rests on.
  const {
    affectedOrganisationId,
    addressedOrganisationId,
    dueDate: _,
    sourceKind,
    ...same
  } = input;
  return Object.fromEntries(
    Object.entries({
      ...same,
      affectedOrgId: affectedOrganisationId,
      addressedOrgId: addressedOrganisationId,
      sourceKind,
    }).filter(([, value]) => value !== undefined),
  );
}
