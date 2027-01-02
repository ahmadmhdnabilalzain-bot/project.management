/** Every amount is whole fils. Every rate is in basis points. Figures are cumulative to date. */

export interface MeasuredLine {
  /** Cumulative measured quantity in ten-thousandths, as a bill of quantities holds it. */
  readonly quantityE4: bigint;
  readonly rateMinor: bigint;
}

export interface LumpSumLine {
  readonly valueMinor: bigint;
  /** Cumulative share complete. */
  readonly completeBp: number;
}

export type AdvanceRecovery =
  /** In proportion to the gross valuation over the adjusted contract sum. */
  | { readonly method: 'pro_rata' }
  /** Linear between two shares of the adjusted contract sum. */
  | { readonly method: 'linear'; readonly startBp: number; readonly endBp: number };

export interface Retention {
  readonly rateBp: number;
  /** Of the adjusted contract sum; null where the contract states no cap. */
  readonly capBp: number | null;
  /** Where the contract states another base than the gross valuation. */
  readonly baseMinor?: bigint;
}

export interface ValuationInput {
  readonly contractSumMinor: bigint;
  /** All approved variations; negative where omissions outweigh. */
  readonly approvedVariationsMinor: bigint;
  readonly measured: readonly MeasuredLine[];
  readonly lumpSums: readonly LumpSumLine[];
  readonly materialsOnSite: {
    readonly verifiedInvoicesMinor: bigint;
    readonly rateBp: number;
  } | null;
  /** Approved variations valued to date. */
  readonly variationsValuedMinor: bigint;
  readonly otherAdditionsMinor: bigint;
  readonly retention: Retention | null;
  readonly advance: { readonly paidMinor: bigint; readonly recovery: AdvanceRecovery } | null;
  readonly backChargesMinor: bigint;
  readonly otherDeductionsMinor: bigint;
  readonly previouslyCertifiedMinor: bigint;
}

export interface Valuation {
  readonly adjustedSumMinor: bigint;
  readonly measuredMinor: bigint;
  readonly materialsMinor: bigint;
  readonly grossMinor: bigint;
  readonly retentionMinor: bigint;
  readonly advanceRecoveredMinor: bigint;
  /** What an advance guarantee still has to cover (R-26). */
  readonly advanceOutstandingMinor: bigint;
  readonly netValuationMinor: bigint;
  /** Before VAT. Negative where earlier certificates paid too much. */
  readonly netThisPeriodMinor: bigint;
}
