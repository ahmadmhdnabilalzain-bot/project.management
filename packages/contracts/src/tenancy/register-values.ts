/** Values the set-up screens and the API share. */

/**
 * Who may host a project: the project owner's side or a consultant (L-043, L-045). An MEP
 * consultant appointed by the owner is its own party type, `mep_consultant`.
 */
export const HOST_PARTY_TYPES = ['developer', 'pmc', 'lead_consultant', 'mep_consultant'] as const;

export const EMIRATES = [
  'abu_dhabi',
  'dubai',
  'sharjah',
  'ajman',
  'umm_al_quwain',
  'ras_al_khaimah',
  'fujairah',
] as const;

/** The roles held in a company. Equal to the policy's list: a test holds the two together. */
export const COMPANY_ROLE_KEYS = [
  'tenant_admin',
  'read_only_auditor',
  'organisation_admin',
  'hr_officer',
  'timekeeper_hr',
  'finance_manager',
  'developer_finance',
  'consultant_finance',
  'tax_officer',
  'contractor_hr',
  'wps_submitter',
] as const;
