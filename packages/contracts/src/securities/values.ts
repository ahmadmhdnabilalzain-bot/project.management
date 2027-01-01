/** The closed sets of bonds and insurance. The database CHECK constraints are built from these. */

export const BOND_KINDS = ['bid', 'performance', 'advance_payment', 'retention', 'other'] as const;
export type BondKind = (typeof BOND_KINDS)[number];

export const INSURANCE_CLASSES = [
  'contractors_all_risks',
  'third_party_liability',
  'workmens_compensation',
  'professional_indemnity',
  'plant_and_equipment',
  'other',
] as const;
export type InsuranceClass = (typeof INSURANCE_CLASSES)[number];

/** `active` until the security is ended in one of the other ways. */
export const SECURITY_STATUSES = ['active', 'released', 'called', 'cancelled'] as const;
export type SecurityStatus = (typeof SECURITY_STATUSES)[number];

export const SECURITY_END_STATUSES = ['released', 'called', 'cancelled'] as const;
export type SecurityEndStatus = (typeof SECURITY_END_STATUSES)[number];

/** Days before expiry on which a warning is sent once (R-24). */
export const EXPIRY_WARNING_DAYS = [90, 60, 30] as const;
/** From this many days before expiry a warning is sent every day. */
export const EXPIRY_DAILY_FROM_DAYS = 14;

/**
 * The warning a security that expires in `daysLeft` days is owed today, named so that each is sent
 * once; `null` when none is due. An expired security is not warned about here: it shows as expired.
 */
export function expiryWarning(daysLeft: number): string | null {
  if (daysLeft < 0) return null;
  if (daysLeft <= EXPIRY_DAILY_FROM_DAYS) return `day_${String(daysLeft)}`;
  // The nearest threshold passed: a run that was late still sends the one that matters now.
  const passed = [...EXPIRY_WARNING_DAYS].reverse().find((days) => daysLeft <= days);
  return passed === undefined ? null : `before_${String(passed)}`;
}
