/** The fixed words of the emergency contact tree (design `docs/design/emergency-contact-tree.md`). */
export const EMERGENCY_KINDS = [
  'fire',
  'injury',
  'collapse',
  'utility_strike',
  'security',
] as const;
export type EmergencyKind = (typeof EMERGENCY_KINDS)[number];

/** What one line of a call list calls: a seat of the chart, a person, or an outside service. */
export const EMERGENCY_ENTRY_KINDS = ['position', 'named_contact', 'external'] as const;
export const EMERGENCY_ENTRY_STATUSES = ['suggested', 'active', 'retired'] as const;
/** A personal number is refused (rule R-EM-2), so there is no basis for one. */
export const EMERGENCY_PHONE_BASES = ['site_issued', 'work'] as const;
export const EMERGENCY_SERVICE_KINDS = [
  'police',
  'ambulance',
  'civil_defence',
  'hospital',
  'clinic',
  'utility',
  'security',
  'other',
] as const;
export const EMERGENCY_VERIFICATIONS = ['verified', 'unverified', 'tenant_entered'] as const;

/** One call list holds at most this many lines, and a reorder names them all. */
export const EMERGENCY_LINES_PER_LIST = 50;

/** Digits with an optional leading plus (rule R-EM-1). */
export const EMERGENCY_PHONE_PATTERN = /^\+?[0-9]{3,15}$/;

const PUBLIC_SOURCE =
  'https://u.ae/en/information-and-services/justice-safety-and-the-law/Safety/handling-emergencies';

/**
 * The UAE public numbers, read on the official page on the day named (design section 3.1). They
 * change only with a release. No other number ships with the product.
 */
export const EMERGENCY_PUBLIC_NUMBERS = [
  { code: 'uae_police', phone: '999', serviceKind: 'police' },
  { code: 'uae_ambulance', phone: '998', serviceKind: 'ambulance' },
  { code: 'uae_civil_defence', phone: '997', serviceKind: 'civil_defence' },
] as const;
export const EMERGENCY_PUBLIC_NUMBER_SOURCE = { url: PUBLIC_SOURCE, checkedOn: '2026-12-07' };
export const EMERGENCY_PUBLIC_CODES = ['uae_police', 'uae_ambulance', 'uae_civil_defence'] as const;
export type EmergencyPublicCode = (typeof EMERGENCY_PUBLIC_CODES)[number];
