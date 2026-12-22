/**
 * Value lists behind the text + CHECK "enums" of the tenancy tables. They are
 * duplicated from `@pm/contracts` on purpose: drizzle-kit loads the schema
 * without a built contracts package. `tenancy-enums.test.ts` fails if the two
 * ever drift apart.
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
export const PARTY_TIERS = ['ownership', 'consultancy', 'execution', 'verification'] as const;
export const ACCESS_MODES = ['user', 'record_only'] as const;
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
export type PartyTypeId = (typeof PARTY_TYPES)[number];

/** Class of each type. The generated `participants.party_class` column is this table (R-55). */
export const PARTY_TYPE_CLASS = {
  developer: 'developer',
  pmc: 'developer',
  cost_consultant: 'developer',
  lead_consultant: 'consultant',
  mep_consultant: 'consultant',
  design_subconsultant: 'consultant',
  supervision_consultant: 'consultant',
  main_contractor: 'contractor',
  enabling_contractor: 'contractor',
  nominated_subcontractor: 'subcontractor',
  domestic_subcontractor: 'subcontractor',
  supplier: 'supplier',
  manpower_agency: 'supplier',
  testing_lab: 'verifier',
  tpi_agency: 'verifier',
  commissioning_agent: 'verifier',
  hotel_operator: 'verifier',
  insurer_broker: 'financier',
  bonding_bank: 'financier',
  authority: 'authority',
  master_developer: 'authority',
  fm_operator: 'operator',
} as const satisfies Record<PartyTypeId, (typeof PARTY_CLASSES)[number]>;

/** Tier of each type. The generated `participants.tier` column is this table (spec 01 §3.7). */
export const PARTY_TYPE_TIER = {
  developer: 'ownership',
  pmc: 'ownership',
  cost_consultant: 'ownership',
  lead_consultant: 'consultancy',
  mep_consultant: 'consultancy',
  design_subconsultant: 'consultancy',
  supervision_consultant: 'consultancy',
  main_contractor: 'execution',
  enabling_contractor: 'execution',
  nominated_subcontractor: 'execution',
  domestic_subcontractor: 'execution',
  supplier: 'execution',
  manpower_agency: 'execution',
  testing_lab: 'verification',
  tpi_agency: 'verification',
  commissioning_agent: 'verification',
  hotel_operator: 'verification',
  insurer_broker: 'execution',
  bonding_bank: 'execution',
  authority: 'verification',
  master_developer: 'verification',
  fm_operator: 'verification',
} as const satisfies Record<PartyTypeId, (typeof PARTY_TIERS)[number]>;

/**
 * Types with no login: the CHECK refuses `user` for them. Authorities, master developers and FM
 * operators (L-040, L-042), and the subcontractor and supplier classes (L-061, RULINGS §14).
 */
export const RECORD_ONLY_TYPES = [
  'nominated_subcontractor',
  'domestic_subcontractor',
  'supplier',
  'manpower_agency',
  'authority',
  'master_developer',
  'fm_operator',
] as const;
/** Types that are record-only in R1 and may gain a login later: either mode is valid. */
export const EITHER_MODE_TYPES = [
  'testing_lab',
  'tpi_agency',
  'insurer_broker',
  'bonding_bank',
] as const;
/** Every other type has people who log in: the CHECK refuses `record_only` for them. */
export const USER_ONLY_TYPES = PARTY_TYPES.filter(
  (type) =>
    !(RECORD_ONLY_TYPES as readonly string[]).includes(type) &&
    !(EITHER_MODE_TYPES as readonly string[]).includes(type),
);

/**
 * Who may host a project: the project owner's side or a consultant (L-043, L-045). An MEP
 * consultant appointed by the owner is its own party type, `mep_consultant`.
 */
export const HOST_PARTY_TYPES = ['developer', 'pmc', 'lead_consultant', 'mep_consultant'] as const;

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
export const TRADE_SPECIALISMS = ['mep', 'facade', 'fit_out', 'civil', 'other'] as const;
export const SPECIALISMS = [...DESIGN_SPECIALISMS, 'fit_out', 'civil', 'other'] as const;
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
export const PARTICIPANT_STATUSES = ['invited', 'active', 'suspended', 'removed'] as const;
export const MEMBERSHIP_STATUSES = ['active', 'inactive'] as const;
export const MFA_STATUSES = ['not_enrolled', 'enrolled'] as const;
export const LOCALES = ['en', 'ar'] as const;
export const EMIRATES = [
  'abu_dhabi',
  'dubai',
  'sharjah',
  'ajman',
  'umm_al_quwain',
  'ras_al_khaimah',
  'fujairah',
] as const;
