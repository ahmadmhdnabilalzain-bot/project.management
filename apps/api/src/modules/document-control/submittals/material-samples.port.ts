import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

/**
 * Where an approved material sample is published for the client's side to see. The material-samples
 * module owns the register and what of the record goes into it (`docs/design/material-samples.md`
 * §3.2, M16); it reads those facts itself, under this transaction's scope.
 */
export interface MaterialSamples {
  /**
   * Called in the decision's transaction when a `material_sample` closes with code A or B. A throw
   * rolls the decision back.
   */
  publishApproved(
    tx: TenantTransaction,
    sample: { readonly submittalId: string; readonly instanceId: string; readonly cycle: number },
  ): Promise<void>;
}

/** Until the register exists nothing is published: the sample stays behind the submittal. */
export const noMaterialSamples: MaterialSamples = {
  publishApproved: () => Promise.resolve(),
};

export const MATERIAL_SAMPLES = Symbol('MATERIAL_SAMPLES');
