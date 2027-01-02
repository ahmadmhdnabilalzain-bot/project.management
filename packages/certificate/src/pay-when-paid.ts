/** The rules of a subcontract certificate (spec 05, R-18 to R-20). */
import { halfUp, notNegative, smaller } from './money.js';

export type PayWhenPaidMode = 'none' | 'proportional' | 'full';

export interface Payable {
  readonly payableMinor: bigint;
  /** Still owed to the subcontractor: deferred, never written off (R-20). */
  readonly deferredMinor: bigint;
}

export function payableWhenPaid(input: {
  readonly mode: PayWhenPaidMode;
  readonly netMinor: bigint;
  /** Of the linked certificate to the client. */
  readonly certifiedMinor: bigint;
  readonly receivedMinor: bigint;
  readonly isLongStopPassed?: boolean;
}): Payable {
  const net = notNegative(input.netMinor, 'net amount');
  const certified = notNegative(input.certifiedMinor, 'client amount certified');
  const received = smaller(notNegative(input.receivedMinor, 'client amount received'), certified);
  const released = (): bigint => {
    if (input.mode === 'none' || input.isLongStopPassed === true) return net;
    if (certified === 0n) return 0n;
    if (input.mode === 'full') return received === certified ? net : 0n;
    return halfUp(net * received, certified);
  };
  const payableMinor = released();
  return { payableMinor, deferredMinor: net - payableMinor };
}

/** R-18: whether the cumulative certified amount would pass what the subcontract is worth. */
export function exceedsSubcontractValue(input: {
  readonly certifiedMinor: bigint;
  readonly subcontractMinor: bigint;
  readonly approvedVariationsMinor: bigint;
}): boolean {
  return input.certifiedMinor > input.subcontractMinor + input.approvedVariationsMinor;
}
