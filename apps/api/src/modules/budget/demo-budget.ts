/** Invented cost codes of two demo companies. Amounts are whole dirhams. */
export interface DemoCostCode {
  /** Demo company reference. */
  readonly owner: string;
  readonly code: string;
  readonly name: string;
  readonly budgetAed: number;
  readonly forecastAed?: number;
  /** The title of a contract the owner is the employer of, and what of it falls on this code. */
  readonly commitments?: readonly (readonly [string, number])[];
}

export const DEMO_COST_CODES: readonly DemoCostCode[] = [
  {
    owner: 'gc-ironbark',
    code: '03.10',
    name: 'Substructure concrete',
    budgetAed: 9_800_000,
    forecastAed: 10_150_000,
    commitments: [['Waterproofing subcontract', 2_200_000]],
  },
  {
    owner: 'gc-ironbark',
    code: '08.40',
    name: 'Facade and glazing',
    budgetAed: 15_000_000,
    forecastAed: 14_700_000,
    commitments: [['Facade and glazing subcontract', 14_500_000]],
  },
  {
    owner: 'gc-ironbark',
    code: '09.20',
    name: 'Ceilings and partitions',
    budgetAed: 5_000_000,
    forecastAed: 5_350_000,
    commitments: [['Ceilings and partitions subcontract', 5_200_000]],
  },
  {
    owner: 'gc-ironbark',
    code: '14.20',
    name: 'Passenger lifts',
    budgetAed: 7_000_000,
    commitments: [['Passenger lifts subcontract', 6_800_000]],
  },
  {
    owner: 'dev-cedar-plateau',
    code: 'D-100',
    name: 'Construction contracts',
    budgetAed: 125_000_000,
    forecastAed: 122_500_000,
    commitments: [
      ['Main construction contract (civil, architectural and structure package)', 84_000_000],
      ['MEP package contract, appointed directly by the developer', 36_000_000],
    ],
  },
  {
    owner: 'dev-cedar-plateau',
    code: 'D-200',
    name: 'Consultancy fees',
    budgetAed: 5_800_000,
    forecastAed: 5_450_000,
    commitments: [
      ['Lead consultant agreement', 4_300_000],
      ['MEP design and supervision consultancy agreement', 1_150_000],
    ],
  },
];
