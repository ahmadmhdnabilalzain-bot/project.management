/**
 * Value lists behind the text + CHECK "enums" of the tenancy tables. They are
 * duplicated from `@pm/contracts` on purpose: drizzle-kit loads the schema
 * without a built contracts package. `tenancy-enums.test.ts` fails if the two
 * ever drift apart.
 */
export const PARTY_TYPES = [
  'developer',
  'consultant',
  'contractor',
  'subcontractor',
  'supplier',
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
