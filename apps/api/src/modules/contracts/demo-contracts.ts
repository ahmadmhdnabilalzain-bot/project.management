/**
 * The demo contract tree: `docs/design/demo-seed/05-money-and-permits.yaml` mapped as
 * `docs/design/contracts-minimal.md` section 9 says. A parent always comes before its children, and
 * the first main contract is the primary one.
 */
import type { ContractForm, ContractKind, ContractRole, PricingBasis } from './contract-values.js';

export interface DemoContract {
  /** The seed id. The place in this list gives the contract its number. */
  readonly id: string;
  readonly kind: ContractKind;
  readonly title: string;
  /** Whole dirhams. */
  readonly amountAed: number;
  readonly parent?: string;
  readonly contractForm?: ContractForm;
  readonly pricingBasis?: PricingBasis;
  /** Demo company reference. The employer creates the contract. */
  readonly employer: string;
  readonly contractor: string;
  readonly roles?: readonly (readonly [string, ContractRole])[];
  /**
   * The completion date, in days from the day the demo is made. Invented for the demo: the design
   * gives none. 290 is the project's handover day in `01-project.yaml`.
   */
  readonly completionDay?: number;
}

export const DEMO_CONTRACTS: readonly DemoContract[] = [
  {
    id: 'con-main',
    kind: 'main',
    title: 'Main construction contract (civil, architectural and structure package)',
    amountAed: 84_000_000,
    contractForm: 'fidic_red',
    pricingBasis: 'measured',
    employer: 'dev-cedar-plateau',
    contractor: 'gc-ironbark',
    completionDay: 290,
    roles: [
      ['pmc-northgate', 'pmc'],
      ['qs-brasswell', 'pqs'],
      ['sup-keystone', 'engineer'],
    ],
  },
  {
    id: 'con-mep',
    kind: 'main',
    title: 'MEP package contract, appointed directly by the developer',
    amountAed: 36_000_000,
    contractForm: 'fidic_red',
    pricingBasis: 'measured',
    employer: 'dev-cedar-plateau',
    contractor: 'mep-palmcool',
    completionDay: 275,
    roles: [
      ['pmc-northgate', 'pmc'],
      ['qs-brasswell', 'pqs'],
      ['mepc-cobalt-grove', 'engineer'],
    ],
  },
  {
    id: 'con-lead',
    kind: 'consultancy',
    title: 'Lead consultant agreement',
    amountAed: 4_300_000,
    employer: 'dev-cedar-plateau',
    contractor: 'lead-alder-finch',
    roles: [['pmc-northgate', 'pmc']],
  },
  {
    id: 'con-mepc',
    kind: 'consultancy',
    title: 'MEP design and supervision consultancy agreement',
    amountAed: 1_150_000,
    employer: 'dev-cedar-plateau',
    contractor: 'mepc-cobalt-grove',
  },
  {
    id: 'con-ridgeline',
    kind: 'consultancy',
    title: 'Structural design subconsultancy agreement',
    amountAed: 900_000,
    parent: 'con-lead',
    employer: 'lead-alder-finch',
    contractor: 'struct-ridgeline',
  },
  {
    id: 'con-sentinel',
    kind: 'subcontract',
    title: 'CCTV and security systems subcontract',
    amountAed: 2_400_000,
    parent: 'con-mep',
    employer: 'mep-palmcool',
    contractor: 'nsc-sentinel-vision',
  },
  {
    id: 'con-skyhollow',
    kind: 'subcontract',
    title: 'Passenger lifts subcontract',
    amountAed: 6_800_000,
    parent: 'con-main',
    employer: 'gc-ironbark',
    contractor: 'nsc-skyhollow-lifts',
  },
  {
    id: 'con-meadowlark',
    kind: 'subcontract',
    title: 'Ceilings and partitions subcontract',
    amountAed: 5_200_000,
    parent: 'con-main',
    employer: 'gc-ironbark',
    contractor: 'dom-meadowlark-ceilings',
  },
  {
    id: 'con-glasswing',
    kind: 'subcontract',
    title: 'Facade and glazing subcontract',
    amountAed: 14_500_000,
    parent: 'con-main',
    employer: 'gc-ironbark',
    contractor: 'dom-glasswing-facade',
  },
  {
    id: 'con-tidemark',
    kind: 'subcontract',
    title: 'Waterproofing subcontract',
    amountAed: 2_200_000,
    parent: 'con-main',
    employer: 'gc-ironbark',
    contractor: 'dom-tidemark-wp',
  },
  {
    id: 'con-emberline',
    kind: 'subcontract',
    title: 'Fire protection systems subcontract',
    amountAed: 3_100_000,
    parent: 'con-mep',
    employer: 'mep-palmcool',
    contractor: 'dom-emberline-fire',
  },
  {
    id: 'con-quillon',
    kind: 'subcontract',
    title: 'HVAC subcontract',
    amountAed: 9_500_000,
    parent: 'con-mep',
    employer: 'mep-palmcool',
    contractor: 'dom-quillon-hvac',
  },
  {
    id: 'con-bluewren',
    kind: 'subcontract',
    title: 'Plumbing and drainage subcontract',
    amountAed: 4_200_000,
    parent: 'con-mep',
    employer: 'mep-palmcool',
    contractor: 'dom-bluewren-plumbing',
  },
  {
    id: 'con-amberfield',
    kind: 'subcontract',
    title: 'Electrical boards subcontract',
    amountAed: 5_600_000,
    parent: 'con-mep',
    employer: 'mep-palmcool',
    contractor: 'dom-amberfield-boards',
  },
  {
    id: 'con-tidewater',
    kind: 'supply',
    title: 'Electrical supplies order',
    amountAed: 1_400_000,
    parent: 'con-mep',
    employer: 'mep-palmcool',
    contractor: 'sup-tidewater-electrical',
  },
];
