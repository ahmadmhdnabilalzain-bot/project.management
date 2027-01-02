/**
 * The fixed ids of the hosted demo's project, as `infra/render/demo/seed.sql` writes them. A test
 * fails if the two differ.
 */
export const DEMO_IDS = {
  tenantId: '10000000-0000-4000-8000-000000000001',
  projectId: '20000000-0000-4000-8000-000000000001',
  /** The tower: the demo has no gate of its own in the location tree. */
  gateLocationId: '50000000-0000-4000-8000-000000000001',
  mainContractorOrgId: '30000000-0000-4000-8000-000000000001',
  /** Enrolment takes two people: Dina Karlsson registers a device, Faris Delacroix approves it. */
  enrollerUserId: '70000000-0000-4000-8000-000000000003',
  approverUserId: '70000000-0000-4000-8000-000000000004',
} as const;

/** The company reference of each demo worker's employer. */
export const DEMO_EMPLOYERS: ReadonlyMap<string, string> = new Map([
  ['gc-ironbark', '30000000-0000-4000-8000-000000000001'],
  ['mep-palmcool', '30000000-0000-4000-8000-000000000005'],
  ['nsc-sentinel-security', '30000000-0000-4000-8000-000000000006'],
  ['dom-meadowlark-ceilings', '30000000-0000-4000-8000-000000000007'],
  ['dom-amberfield-boards', '30000000-0000-4000-8000-000000000008'],
  ['dom-quillon-hvac', '30000000-0000-4000-8000-000000000009'],
  ['dom-emberline-fire', '30000000-0000-4000-8000-000000000014'],
  ['dom-bluewren-plumbing', '30000000-0000-4000-8000-000000000015'],
  ['nsc-skyhollow-lifts', '30000000-0000-4000-8000-000000000016'],
  ['dom-glasswing-facade', '30000000-0000-4000-8000-000000000017'],
  ['dom-tidemark-wp', '30000000-0000-4000-8000-000000000018'],
]);
