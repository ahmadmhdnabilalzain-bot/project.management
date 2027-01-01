/**
 * The demo claims: those the showcase shows (`features/showcase/money/data`), the late one
 * included. A test compares the two. Days count from the day the demo is seeded.
 */
export interface DemoClaim {
  readonly claimNo: number;
  /** The reference of the demo contract. */
  readonly contract: 'con-main' | 'con-mep';
  readonly stage: 'submitted' | 'certified' | 'paid';
  readonly submittedDay: number;
  readonly certifiedDay: number | null;
  readonly dueDay: number;
  readonly paidDay: number | null;
  /** Whole dirhams, net. The contractor's alone. */
  readonly amountAed: number;
}

const claim = (
  claimNo: number,
  contract: DemoClaim['contract'],
  stage: DemoClaim['stage'],
  [submittedDay, certifiedDay, dueDay, paidDay]: readonly [
    number,
    number | null,
    number,
    number | null,
  ],
  amountAed: number,
): DemoClaim => ({
  claimNo,
  contract,
  stage,
  submittedDay,
  certifiedDay,
  dueDay,
  paidDay,
  amountAed,
});

export const DEMO_CLAIMS: readonly DemoClaim[] = [
  claim(7, 'con-main', 'paid', [-193, -175, -119, -122], 3_360_000),
  claim(8, 'con-main', 'paid', [-163, -143, -87, -80], 3_680_000),
  claim(9, 'con-main', 'paid', [-133, -114, -58, -60], 3_840_000),
  claim(10, 'con-main', 'paid', [-103, -84, -28, -11], 4_080_000),
  claim(11, 'con-main', 'certified', [-73, -65, -9, null], 4_730_000),
  claim(12, 'con-main', 'certified', [-43, -26, 30, null], 5_580_000),
  claim(13, 'con-main', 'submitted', [-22, null, -1, null], 5_940_000),
  claim(12, 'con-mep', 'paid', [-46, -32, -2, -4], 1_520_000),
  claim(13, 'con-mep', 'certified', [-16, -3, 27, null], 1_680_000),
];
