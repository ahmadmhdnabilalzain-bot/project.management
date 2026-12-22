import { z } from 'zod';

/**
 * Party catalogue v2 (spec 01 §3.7 and §4.2, `docs/product/PARTIES.md` §1 and §2,
 * ledger L-038, L-040, L-042, L-043, L-044).
 *
 * - A party **class** is the access ceiling (spec 01 §3.4.1). There are nine.
 * - A party **type** is the specific appointment on a project. Each type belongs
 *   to exactly one class and one **tier**. Class and tier are derived from the
 *   type and are never written (R-55).
 * - A participant is a **platform user** (its people log in) or **record-only**
 *   (nobody from it logs in, R-62).
 *
 * The lists are duplicated in `apps/api/src/platform/database/schema/tenancy-enums.ts`
 * on purpose (drizzle-kit loads the schema without a built contracts package).
 * `tenancy-enums.test.ts` fails if the two drift, and
 * `database-catalogue.integration.test.ts` fails if the database disagrees.
 */

export const PARTY_CLASSES = [
  'developer',
  'consultant',
  'contractor',
  'subcontractor',
  'supplier',
  'verifier',
  'financier',
  'authority',
  'operator',
] as const;
export const partyClassSchema = z.enum(PARTY_CLASSES);
export type PartyClass = z.infer<typeof partyClassSchema>;

export const PARTY_TIERS = ['ownership', 'consultancy', 'execution', 'verification'] as const;
export const partyTierSchema = z.enum(PARTY_TIERS);
export type PartyTier = z.infer<typeof partyTierSchema>;

export const ACCESS_MODES = ['user', 'record_only'] as const;
export const accessModeSchema = z.enum(ACCESS_MODES);
export type AccessMode = z.infer<typeof accessModeSchema>;

/**
 * Every party type, grouped by class in the order of PARTIES.md §1.1. The
 * database CHECK and the generated `party_class` column follow this list.
 */
export const PARTY_TYPES = [
  'developer',
  'pmc',
  'cost_consultant',
  'lead_consultant',
  'mep_consultant',
  'design_subconsultant',
  'supervision_consultant',
  'main_contractor',
  'enabling_contractor',
  'nominated_subcontractor',
  'domestic_subcontractor',
  'supplier',
  'manpower_agency',
  'testing_lab',
  'tpi_agency',
  'commissioning_agent',
  'hotel_operator',
  'insurer_broker',
  'bonding_bank',
  'authority',
  'master_developer',
  'fm_operator',
] as const;
export const partyTypeSchema = z.enum(PARTY_TYPES);
export type PartyType = z.infer<typeof partyTypeSchema>;

export interface PartyTypeDefinition {
  readonly class: PartyClass;
  readonly tier: PartyTier;
  /** The access modes a participant of this type may have. */
  readonly accessModes: readonly AccessMode[];
  /** The mode a new participant of this type gets when the request names none (R1). */
  readonly defaultAccessMode: AccessMode;
}

const USER_ONLY = ['user'] as const;
const RECORD_ONLY = ['record_only'] as const;
const EITHER = ['user', 'record_only'] as const;

/**
 * The catalogue. Record-only types allow only `record_only`: `authority` and
 * `master_developer` (L-040), `fm_operator` (L-042), and every type of the
 * `subcontractor` and `supplier` classes, whose work the main contractor enters
 * (L-061, RULINGS §14).
 * Types that are record-only in R1 and gain a login later (`testing_lab` and
 * `tpi_agency` from R2, `insurer_broker`, `bonding_bank`) allow both and default
 * to `record_only`. There is no `escrow_bank` type (L-055).
 */
export const PARTY_TYPE_CATALOGUE = {
  developer: {
    class: 'developer',
    tier: 'ownership',
    accessModes: USER_ONLY,
    defaultAccessMode: 'user',
  },
  pmc: { class: 'developer', tier: 'ownership', accessModes: USER_ONLY, defaultAccessMode: 'user' },
  cost_consultant: {
    class: 'developer',
    tier: 'ownership',
    accessModes: USER_ONLY,
    defaultAccessMode: 'user',
  },
  lead_consultant: {
    class: 'consultant',
    tier: 'consultancy',
    accessModes: USER_ONLY,
    defaultAccessMode: 'user',
  },
  mep_consultant: {
    class: 'consultant',
    tier: 'consultancy',
    accessModes: USER_ONLY,
    defaultAccessMode: 'user',
  },
  design_subconsultant: {
    class: 'consultant',
    tier: 'consultancy',
    accessModes: USER_ONLY,
    defaultAccessMode: 'user',
  },
  supervision_consultant: {
    class: 'consultant',
    tier: 'consultancy',
    accessModes: USER_ONLY,
    defaultAccessMode: 'user',
  },
  main_contractor: {
    class: 'contractor',
    tier: 'execution',
    accessModes: USER_ONLY,
    defaultAccessMode: 'user',
  },
  enabling_contractor: {
    class: 'contractor',
    tier: 'execution',
    accessModes: USER_ONLY,
    defaultAccessMode: 'user',
  },
  nominated_subcontractor: {
    class: 'subcontractor',
    tier: 'execution',
    accessModes: RECORD_ONLY,
    defaultAccessMode: 'record_only',
  },
  domestic_subcontractor: {
    class: 'subcontractor',
    tier: 'execution',
    accessModes: RECORD_ONLY,
    defaultAccessMode: 'record_only',
  },
  supplier: {
    class: 'supplier',
    tier: 'execution',
    accessModes: RECORD_ONLY,
    defaultAccessMode: 'record_only',
  },
  manpower_agency: {
    class: 'supplier',
    tier: 'execution',
    accessModes: RECORD_ONLY,
    defaultAccessMode: 'record_only',
  },
  testing_lab: {
    class: 'verifier',
    tier: 'verification',
    accessModes: EITHER,
    defaultAccessMode: 'record_only',
  },
  tpi_agency: {
    class: 'verifier',
    tier: 'verification',
    accessModes: EITHER,
    defaultAccessMode: 'record_only',
  },
  commissioning_agent: {
    class: 'verifier',
    tier: 'verification',
    accessModes: USER_ONLY,
    defaultAccessMode: 'user',
  },
  hotel_operator: {
    class: 'verifier',
    tier: 'verification',
    accessModes: USER_ONLY,
    defaultAccessMode: 'user',
  },
  insurer_broker: {
    class: 'financier',
    tier: 'execution',
    accessModes: EITHER,
    defaultAccessMode: 'record_only',
  },
  bonding_bank: {
    class: 'financier',
    tier: 'execution',
    accessModes: EITHER,
    defaultAccessMode: 'record_only',
  },
  authority: {
    class: 'authority',
    tier: 'verification',
    accessModes: RECORD_ONLY,
    defaultAccessMode: 'record_only',
  },
  master_developer: {
    class: 'authority',
    tier: 'verification',
    accessModes: RECORD_ONLY,
    defaultAccessMode: 'record_only',
  },
  fm_operator: {
    class: 'operator',
    tier: 'verification',
    accessModes: RECORD_ONLY,
    defaultAccessMode: 'record_only',
  },
} as const satisfies Record<PartyType, PartyTypeDefinition>;

/** The class of a party type (R-55). Total over `PartyType`. */
export function partyClassOf(type: PartyType): PartyClass {
  return PARTY_TYPE_CATALOGUE[type].class;
}

/** The tier of a party type (spec 01 §3.7). Total over `PartyType`. */
export function partyTierOf(type: PartyType): PartyTier {
  return PARTY_TYPE_CATALOGUE[type].tier;
}

/** Whether a participant of this type may have this access mode. */
export function isAccessModeAllowed(type: PartyType, mode: AccessMode): boolean {
  return (PARTY_TYPE_CATALOGUE[type].accessModes as readonly AccessMode[]).includes(mode);
}

/** True when none of an organisation's party types takes a login: it has no users. */
export function isRecordOnlyOrganisation(partyTypes: readonly PartyType[]): boolean {
  return !partyTypes.some((type) => isAccessModeAllowed(type, 'user'));
}

/**
 * The v1 ids and where each one goes (spec 01 §3.7, R-55). The ids `consultant`,
 * `contractor` and `subcontractor` became class ids, and `developer` and
 * `supplier` keep their meaning as types. The migration uses exactly this table
 * and fails on any other value.
 */
export const LEGACY_PARTY_TYPE_MAP = {
  developer: 'developer',
  consultant: 'lead_consultant',
  contractor: 'main_contractor',
  subcontractor: 'domestic_subcontractor',
  supplier: 'supplier',
} as const satisfies Record<string, PartyType>;

/** `specialism` of a design sub-consultant (PARTIES.md §1.2). */
export const DESIGN_SPECIALISMS = [
  'architecture',
  'structural',
  'geotechnical',
  'mep',
  'facade',
  'acoustic',
  'vertical_transport',
  'fire_life_safety',
  'sustainability',
  'bim',
  'landscape',
  'interior_design',
  'traffic',
  'surveying',
] as const;
/** `specialism` of a nominated or domestic subcontractor. */
export const TRADE_SPECIALISMS = ['mep', 'facade', 'fit_out', 'civil', 'other'] as const;
/** Every value the `specialism` column accepts. */
export const SPECIALISMS = [
  'architecture',
  'structural',
  'geotechnical',
  'mep',
  'facade',
  'acoustic',
  'vertical_transport',
  'fire_life_safety',
  'sustainability',
  'bim',
  'landscape',
  'interior_design',
  'traffic',
  'surveying',
  'fit_out',
  'civil',
  'other',
] as const;
export const specialismSchema = z.enum(SPECIALISMS);
export type Specialism = z.infer<typeof specialismSchema>;

export const AUTHORITY_KINDS = [
  'municipality',
  'civil_defence',
  'utility',
  'telecom',
  'planning_or_free_zone',
  'roads_transport',
  'security_regulator',
  'land_department',
  'other',
] as const;
export const authorityKindSchema = z.enum(AUTHORITY_KINDS);
export type AuthorityKind = z.infer<typeof authorityKindSchema>;

/** The specialisms each type accepts. A type missing here takes no specialism. */
export const SPECIALISMS_BY_TYPE: Readonly<Partial<Record<PartyType, readonly Specialism[]>>> = {
  design_subconsultant: DESIGN_SPECIALISMS,
  nominated_subcontractor: TRADE_SPECIALISMS,
  domestic_subcontractor: TRADE_SPECIALISMS,
};

/** Whether the type takes an `authority_kind` (only `authority` does). */
export function takesAuthorityKind(type: PartyType): boolean {
  return type === 'authority';
}

/** Why a (type, mode, attributes) combination is refused, or `undefined` when it is valid. */
export type PartyAppointmentProblem =
  'ACCESS_MODE_NOT_ALLOWED' | 'SPECIALISM_NOT_ALLOWED' | 'AUTHORITY_KIND_NOT_ALLOWED';

export function checkPartyAppointment(input: {
  readonly partyType: PartyType;
  readonly accessMode: AccessMode;
  readonly specialism: Specialism | null;
  readonly authorityKind: AuthorityKind | null;
}): PartyAppointmentProblem | undefined {
  if (!isAccessModeAllowed(input.partyType, input.accessMode)) return 'ACCESS_MODE_NOT_ALLOWED';
  if (input.specialism !== null) {
    const allowed = SPECIALISMS_BY_TYPE[input.partyType];
    if (!allowed?.includes(input.specialism)) return 'SPECIALISM_NOT_ALLOWED';
  }
  if (input.authorityKind !== null && !takesAuthorityKind(input.partyType)) {
    return 'AUTHORITY_KIND_NOT_ALLOWED';
  }
  return undefined;
}
