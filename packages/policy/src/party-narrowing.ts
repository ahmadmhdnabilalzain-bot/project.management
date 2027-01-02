import { PARTY_CEILINGS, type PartyClassId, type Permission } from './generated/catalogue.js';

/**
 * A party type maps to exactly one party class and may only narrow that class's
 * ceiling (owner ruling L-038). It never widens it: `decide` checks the class
 * ceiling first, then this set.
 */
export interface PartyTypeNarrowing {
  readonly class: PartyClassId;
  /** The only permissions of the class ceiling this type keeps. */
  readonly permissions: readonly Permission[];
}

/**
 * Permissions of its class that a party type never holds, whatever its narrowing says (spec 01
 * 3.7). PMC and cost consultant act for the client inside the developer class, but are consultants,
 * so they never read a contract value.
 */
export const PARTY_TYPE_EXCLUSIONS: Readonly<Record<string, readonly Permission[]>> = {
  // A PMC manages for the developer and employs nobody: it writes no contract (leader, P-CON-2).
  // Prices of a bill are for the employer and the contractor of the contract only (PARTIES 4.4).
  pmc: ['contract:view_value', 'contract:create', 'contract:edit', 'boq:view_price', 'boq:approve'],
  cost_consultant: ['contract:view_value', 'boq:view_price', 'boq:approve'],
};

/** Party types and their class (spec 01 3.7). A test keeps this equal to the spec table. */
export const PARTY_TYPE_CLASSES: Readonly<Record<string, PartyClassId>> = {
  developer: 'developer',
  pmc: 'developer',
  cost_consultant: 'developer',
  lead_consultant: 'consultant',
  mep_consultant: 'consultant',
  design_subconsultant: 'consultant',
  supervision_consultant: 'consultant',
  enabling_contractor: 'contractor',
  main_contractor: 'contractor',
  nominated_subcontractor: 'subcontractor',
  domestic_subcontractor: 'subcontractor',
  supplier: 'supplier',
  manpower_agency: 'supplier',
  testing_lab: 'verifier',
  tpi_agency: 'verifier',
  commissioning_agent: 'verifier',
  authority: 'authority',
  master_developer: 'authority',
  insurer_broker: 'financier',
  bonding_bank: 'financier',
  hotel_operator: 'verifier',
  fm_operator: 'operator',
};

/**
 * How spec 01 3.7 narrows a type's class ceiling, written as the spec table writes it. A rule can
 * only take away. Where the spec is silent or can be read two ways, the narrower reading is used.
 */
export type PartyTypeRule =
  /** "none": the whole class ceiling. */
  | { readonly keep: 'all' }
  /** Record-only: its people have no login, so it holds nothing under a ceiling (L-040, L-061). */
  | { readonly keep: 'none' }
  /** "removes ...": the class ceiling without these. */
  | { readonly keep: 'except'; readonly removes: readonly Permission[] }
  /** "limited to ...": every action on `resources`, and only `view` on `viewOnly`. */
  | {
      readonly keep: 'only';
      readonly resources: readonly string[];
      readonly viewOnly: readonly string[];
    };

const ALL = { keep: 'all' } as const;
const NONE = { keep: 'none' } as const;
const except = (...removes: Permission[]): PartyTypeRule => ({ keep: 'except', removes });
const only = (resources: string[], viewOnly: string[] = []): PartyTypeRule => ({
  keep: 'only',
  resources,
  viewOnly,
});

/** A stage is administered by the client side, or by the lead consultant that hosts alone. */
const STAGE_ADMIN = 'project_stage:admin';
const NOC_WRITES = ['noc:create', 'noc:edit', 'noc:submit'] as const;
/** The owner's tenders are run by the lead consultant alone (tender design 4.2). */
const TENDER_WRITES = [
  'tender_package:create',
  'tender_package:edit',
  'tender_package:issue',
] as const;
/** The list spec 01 3.7 gives the manpower agency, testing lab and hotel operator. */
const RECORD_SHARING = only(
  ['document', 'correspondence', 'ball_in_court', 'report'],
  ['project_stage'],
);

export const PARTY_TYPE_RULES: Readonly<Record<string, PartyTypeRule>> = {
  developer: ALL,
  pmc: ALL,
  // "create for sample_mismatch only" is a condition a permission cannot carry: create is denied.
  cost_consultant: only(
    [
      'document',
      'correspondence',
      'meeting',
      'minutes',
      'meeting_action',
      'report',
      'ball_in_court',
      'dashboard',
    ],
    // It reads quantities, never rates (design bill-of-quantities.md section 2).
    ['submittal', 'rfi', 'deviation', 'project_stage', 'boq'],
  ),
  lead_consultant: ALL,
  mep_consultant: except(STAGE_ADMIN, ...TENDER_WRITES),
  design_subconsultant: except(
    'drawing:publish',
    'drawing:manage_register',
    'transmittal:void',
    'rfi:close',
    'rfi:reopen',
    ...NOC_WRITES,
    STAGE_ADMIN,
    ...TENDER_WRITES,
  ),
  supervision_consultant: except(
    'drawing:create',
    'drawing:edit',
    'drawing:publish',
    'drawing:manage_register',
    'transmittal:void',
    ...NOC_WRITES,
    STAGE_ADMIN,
    ...TENDER_WRITES,
  ),
  enabling_contractor: except(
    'noc:record_decision',
    'noc:close',
    // A subcontract tender is the main contractor's own (L-061).
    'tender_package:view',
    'tender_package:create',
    'tender_package:edit',
    'tender_package:issue',
    'tender_package:cancel',
  ),
  main_contractor: ALL,
  nominated_subcontractor: NONE,
  domestic_subcontractor: NONE,
  supplier: NONE,
  manpower_agency: NONE,
  testing_lab: RECORD_SHARING,
  tpi_agency: except('snag:create'),
  commissioning_agent: ALL,
  hotel_operator: RECORD_SHARING,
  insurer_broker: NONE,
  bonding_bank: NONE,
  authority: NONE,
  master_developer: NONE,
  fm_operator: NONE,
};

/** Whether a rule keeps a permission of the class ceiling. `viewOnly` means the action `view` alone. */
export function ruleKeeps(rule: PartyTypeRule, permission: string): boolean {
  if (rule.keep === 'all') return true;
  if (rule.keep === 'none') return false;
  if (rule.keep === 'except') return !(rule.removes as readonly string[]).includes(permission);
  const [resource = '', action] = permission.split(':');
  return (
    rule.resources.includes(resource) || (action === 'view' && rule.viewOnly.includes(resource))
  );
}

const rulesByType = Object.entries(PARTY_TYPE_RULES);

function classOf(type: string): PartyClassId {
  const partyClass = PARTY_TYPE_CLASSES[type];
  if (partyClass === undefined) throw new Error(`Party type ${type} has no class.`);
  return partyClass;
}

/** Types that hold their whole class ceiling. Any other type needs a narrowing entry. */
export const UNNARROWED_PARTY_TYPES: ReadonlySet<string> = new Set(
  rulesByType.filter(([, rule]) => rule.keep === 'all').map(([type]) => type),
);

/**
 * Narrowing by party type id (`Principal.partyTypeId`): the class ceiling after the type's rule.
 */
export const PARTY_TYPE_NARROWING: Readonly<Record<string, PartyTypeNarrowing>> =
  Object.fromEntries(
    rulesByType
      .filter(([, rule]) => rule.keep !== 'all')
      .map(([type, rule]) => {
        const partyClass = classOf(type);
        const permissions = PARTY_CEILINGS[partyClass].filter((p) => ruleKeeps(rule, p));
        return [type, { class: partyClass, permissions }];
      }),
  );
