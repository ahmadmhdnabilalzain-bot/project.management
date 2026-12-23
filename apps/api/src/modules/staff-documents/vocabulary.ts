/** The closed lists of the catalogue. The database CHECKs and the seed validation share them. */
export const SUBJECT_KINDS = ['person', 'company'] as const;
export const DOCUMENT_DOMAINS = [
  'identity',
  'immigration',
  'employment',
  'insurance',
  'medical',
  'licence',
  'training',
  'competency',
  'company',
] as const;
export const STATUS_CATEGORIES = [
  'right_to_work',
  'insurance',
  'competency',
  'induction',
  'none',
] as const;
export const SENSITIVITIES = ['S0', 'S1', 'S2', 'S3'] as const;
export const EXPIRY_SOURCES = ['own', 'organisation_licence', 'external'] as const;
export const EMIRATE_PROFILES = ['any', 'dubai', 'abu_dhabi'] as const;
export const LEGAL_BASES = ['law', 'practice', 'unverified'] as const;
export const ALERT_AUDIENCES = ['hr_officer', 'hse_manager', 'pro', 'project_manager'] as const;
export const STAFF_TIERS = ['management', 'engineer', 'supervisor', 'trade', 'labour'] as const;
export const SEVERITIES = ['blocking', 'conditional', 'advisory'] as const;
export const REGIMES = ['expatriate', 'uae_national', 'gcc_national', 'any'] as const;
export const ROW_ORIGINS = ['system', 'tenant'] as const;

/** The life of a company or person document (design section 3.5). `purged` joins with the purge job. */
export const DOCUMENT_STATES = ['draft', 'submitted', 'superseded', 'archived'] as const;
export type DocumentState = (typeof DOCUMENT_STATES)[number];

/** Who owns the expiry date of a company document: the row itself, or the company's licence. */
export const COMPANY_EXPIRY_SOURCES = ['own', 'organisation_licence'] as const;

export const PERSON_SUBJECT_KINDS = ['user', 'worker'] as const;
export const PERSON_EMIRATE_PROFILES = ['dubai', 'abu_dhabi', 'other'] as const;
/** S3: it is nationality in effect. Only the requirement evaluator reads it. */
export const RESIDENCY_REGIMES = ['expatriate', 'uae_national', 'gcc_national'] as const;
export const PERSON_STATUSES = ['active', 'offboarded'] as const;
