/** The bonds and insurance of the demo project: invented. Days count from the day it is seeded. */
import type { BondKind, InsuranceClass } from '@pm/contracts';

interface DemoSecurity {
  /** Demo company reference of the contractor, and the title of the contract it holds. */
  readonly contractor: string;
  readonly contractTitle: string;
  /** Who issued the bond, or the insurer. */
  readonly by: string;
  readonly startsDay: number;
  readonly expiresDay: number;
  readonly number: string;
}

export interface DemoBond extends DemoSecurity {
  readonly kind: BondKind;
  readonly valueAed: number;
}

export interface DemoPolicy extends DemoSecurity {
  readonly class: InsuranceClass;
  readonly insuredParties: string;
  readonly limitAed: number;
  readonly deductibleAed: number;
  readonly premiumAed: number;
}

const MAIN = 'Main construction contract (civil, architectural and structure package)';
const MEP = 'MEP package contract, appointed directly by the developer';
const INSURED = 'The employer, the main contractor and its subcontractors';

export const DEMO_BONDS: readonly DemoBond[] = [
  {
    contractor: 'gc-ironbark',
    contractTitle: MAIN,
    kind: 'performance',
    by: 'Harbour National Bank',
    startsDay: -340,
    expiresDay: 355,
    number: 'DEMO-PG-0412',
    valueAed: 8_400_000,
  },
  {
    // Close to expiry, so that the register has something to act on.
    contractor: 'gc-ironbark',
    contractTitle: MAIN,
    kind: 'advance_payment',
    by: 'Harbour National Bank',
    startsDay: -340,
    expiresDay: 24,
    number: 'DEMO-APG-0413',
    valueAed: 4_200_000,
  },
  {
    contractor: 'mep-palmcool',
    contractTitle: MEP,
    kind: 'performance',
    by: 'Creek Commercial Bank',
    startsDay: -280,
    expiresDay: 400,
    number: 'DEMO-PG-2207',
    valueAed: 3_600_000,
  },
];

export const DEMO_POLICIES: readonly DemoPolicy[] = [
  {
    contractor: 'gc-ironbark',
    contractTitle: MAIN,
    class: 'contractors_all_risks',
    by: 'Gulf Mutual Insurance',
    insuredParties: INSURED,
    startsDay: -350,
    expiresDay: 320,
    number: 'DEMO-CAR-118',
    limitAed: 84_000_000,
    deductibleAed: 50_000,
    premiumAed: 210_000,
  },
  {
    contractor: 'gc-ironbark',
    contractTitle: MAIN,
    class: 'third_party_liability',
    by: 'Gulf Mutual Insurance',
    insuredParties: INSURED,
    startsDay: -350,
    expiresDay: 12,
    number: 'DEMO-TPL-119',
    limitAed: 10_000_000,
    deductibleAed: 10_000,
    premiumAed: 36_000,
  },
];
