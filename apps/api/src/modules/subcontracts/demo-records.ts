/**
 * Synthetic terms and back-charges of the demo's subcontracts. Days count from the day of seeding.
 * No figure is taken from a real contract.
 */
import type { RaiseBackCharge, SubcontractTermsInput } from '@pm/contracts';

export interface DemoSubcontract {
  readonly contractor: string;
  readonly contractTitle: string;
  readonly terms: SubcontractTermsInput;
  readonly charge?: Omit<RaiseBackCharge, 'currency'> & {
    /** Days before seeding that notice was given; left out while the charge is only raised. */
    readonly notifiedDaysAgo?: number;
  };
}

export const DEMO_SUBCONTRACTS: readonly DemoSubcontract[] = [
  {
    contractor: 'gc-ironbark',
    contractTitle: 'Facade and glazing subcontract',
    terms: {
      pricing: 'lump_sum',
      scope: 'Curtain wall, windows and external doors, supply and install',
      payWhenPaid: true,
      longStopDays: 90,
      backChargeResponseDays: 14,
    },
    charge: {
      cause: 'Cleaning of cement splashes from installed glass panels, level 6',
      evidence: 'Site report and dated photographs of the north elevation',
      costedBasis: 'Two cleaners for three days and the hire of one cradle',
      amountMinor: 1_260_000,
      notifiedDaysAgo: 5,
    },
  },
  {
    contractor: 'gc-ironbark',
    contractTitle: 'Ceilings and partitions subcontract',
    terms: {
      pricing: 're_measured',
      scope: 'Suspended ceilings and drywall partitions, all floors',
      payWhenPaid: false,
    },
    charge: {
      cause: 'Removal of board offcuts left in the stair cores',
      evidence: 'Housekeeping notice and photographs',
      costedBasis: 'One skip and one day of two labourers',
      amountMinor: 185_000,
    },
  },
  {
    contractor: 'gc-ironbark',
    contractTitle: 'Waterproofing subcontract',
    terms: {
      pricing: 'lump_sum',
      scope: 'Basement, podium and roof waterproofing with a ten-year warranty',
      payWhenPaid: false,
      backChargeResponseDays: 21,
    },
  },
];
