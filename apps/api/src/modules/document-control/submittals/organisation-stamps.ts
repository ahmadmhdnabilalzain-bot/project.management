/**
 * The port for a company's own review stamp (design `markup-and-stamps.md` §5): its seal picture
 * and, with M03-5a, its signatory list, step-up and signature. They join the same stamp: there is
 * no second way of drawing one. Until then a company has none, and the stamp draws the words.
 */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export interface OrganisationStamps {
  /** The seal of a company as PNG bytes, when it has one. Read in the decision's transaction. */
  sealOf(tx: TenantTransaction, organisationId: string): Promise<Uint8Array | undefined>;
}

export const NO_ORGANISATION_STAMPS: OrganisationStamps = {
  sealOf: () => Promise.resolve(undefined),
};
