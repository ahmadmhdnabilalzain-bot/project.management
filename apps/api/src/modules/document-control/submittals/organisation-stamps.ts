/**
 * The port for a company's own review stamp (design `markup-and-stamps.md` §5): the seal picture
 * of its registered stamp, which the signatures module keeps with the list of who may draw it.
 * Without one the stamp draws the words alone.
 */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export interface OrganisationStamps {
  /**
   * The seal as PNG bytes, when this person may put their company's seal on this signed review.
   * Read in the decision's transaction.
   */
  sealOf(
    tx: TenantTransaction,
    review: {
      readonly organisationId: string;
      readonly userId: string;
      readonly recordType: string;
      readonly recordId: string;
      readonly signedAt: Date;
    },
  ): Promise<Uint8Array | undefined>;
}

export const NO_ORGANISATION_STAMPS: OrganisationStamps = {
  sealOf: () => Promise.resolve(undefined),
};
