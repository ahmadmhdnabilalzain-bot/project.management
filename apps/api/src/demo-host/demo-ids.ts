/**
 * The fixed ids of `infra/render/demo/seed.sql`. A test of the demo's scripts compares the two.
 */
export const DEMO_HOST = {
  tenantId: '10000000-0000-4000-8000-000000000001',
  tenantName: 'Cedar Plateau (demo)',
  projectId: '20000000-0000-4000-8000-000000000001',
  /** The developer's representative: the name the audit trail gives these records. */
  actorId: '70000000-0000-4000-8000-000000000005',
  /** The main contractor's quantity surveyor: the name on its own payment claim steps. */
  quantitySurveyorId: '70000000-0000-4000-8000-000000000004',
} as const;

/** In the order of their ids. */
const COMPANIES = [
  'gc-ironbark',
  'lead-alder-finch',
  'dev-cedar-plateau',
  'struct-ridgeline',
  'mep-palmcool',
  'nsc-sentinel-vision',
  'dom-meadowlark-ceilings',
  'dom-amberfield-boards',
  'dom-quillon-hvac',
  'pmc-northgate',
  'qs-brasswell',
  'sup-keystone',
  'mepc-cobalt-grove',
  'dom-emberline-fire',
  'dom-bluewren-plumbing',
  'nsc-skyhollow-lifts',
  'dom-glasswing-facade',
  'dom-tidemark-wp',
  'sup-tidewater-electrical',
  'sup-sandridge-steel',
  'sup-coral-boards',
  'lab-terra-check',
] as const;

const PACKAGES = [
  ['wp-substructure', 2],
  ['wp-superstructure', 3],
  ['wp-facade', 4],
  ['wp-blockwork', 5],
  ['wp-mep-first-fix', 6],
  ['wp-ceilings', 7],
  ['wp-security-elv', 8],
  ['wp-finishes', 9],
  ['wp-external', 10],
] as const;

const id = (kind: number, number: number): string =>
  `${kind}0000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

export const demoCompanies = (): ReadonlyMap<string, string> =>
  new Map(COMPANIES.map((reference, index) => [reference, id(3, index + 1)]));

export const demoPackages = (): ReadonlyMap<string, string> =>
  new Map(PACKAGES.map(([reference, number]) => [reference, id(4, number)]));
