/** The closed value lists of the plant register (`docs/design/06-plant-and-equipment-hire.md` 2.4, 2.5). */
export const PLANT_CATEGORIES = [
  'tower_crane',
  'mobile_crane',
  'crawler_crane',
  'hoist',
  'mewp',
  'forklift',
  'excavator',
  'loader',
  'truck',
  'pressure_vessel',
  'scaffold',
  'generator',
  'vehicle',
  'other',
] as const;
export type PlantCategory = (typeof PLANT_CATEGORIES)[number];

export const PLANT_OWNERSHIP = ['owned', 'hired'] as const;
export type PlantOwnership = (typeof PLANT_OWNERSHIP)[number];

export const PLANT_CAPACITY_UNITS = ['kg', 't', 'm3', 'kw', 'm'] as const;
export type PlantCapacityUnit = (typeof PLANT_CAPACITY_UNITS)[number];

export const PLANT_CERTIFICATE_TYPES = [
  'third_party_examination',
  'load_test',
  'scaffold_inspection',
  'pressure_vessel',
  'registration',
  'insurance',
] as const;
export type PlantCertificateType = (typeof PLANT_CERTIFICATE_TYPES)[number];

const LIFTING = ['third_party_examination', 'load_test'] as const;

/**
 * The examinations that certify each category that needs one (R-36). A category not listed needs
 * none, and no other type of certificate puts a listed machine to work: insurance and registration
 * are kept on record only.
 */
export const PLANT_EXAMINATIONS: Readonly<
  Partial<Record<PlantCategory, readonly PlantCertificateType[]>>
> = {
  tower_crane: LIFTING,
  mobile_crane: LIFTING,
  crawler_crane: LIFTING,
  hoist: LIFTING,
  mewp: LIFTING,
  forklift: LIFTING,
  pressure_vessel: ['pressure_vessel'],
  scaffold: ['scaffold_inspection'],
};

const RECORD_ONLY: readonly PlantCertificateType[] = ['registration', 'insurance'];

/** Whether a certificate of this type may be recorded on a machine of this category. */
export const mayCertify = (category: PlantCategory, type: PlantCertificateType): boolean =>
  RECORD_ONLY.includes(type) || (PLANT_EXAMINATIONS[category]?.includes(type) ?? false);

/** What is stored. `expiring` and `expired` are read from the dates, never typed. */
export const PLANT_CERTIFICATE_STORED_STATUSES = [
  'pending_verification',
  'verified',
  'rejected',
  'superseded',
] as const;
export type PlantCertificateStoredStatus = (typeof PLANT_CERTIFICATE_STORED_STATUSES)[number];

export const PLANT_CERTIFICATE_STATES = [
  ...PLANT_CERTIFICATE_STORED_STATUSES,
  'expiring',
  'expired',
] as const;
export type PlantCertificateState = (typeof PLANT_CERTIFICATE_STATES)[number];

/** Whether the machine may be put to work today as far as its certificates go (R-36). */
export const PLANT_CERTIFICATION_STATES = [
  'not_required',
  'certified',
  'expiring',
  'unverified',
  'expired',
  'missing',
] as const;
export type PlantCertificationState = (typeof PLANT_CERTIFICATION_STATES)[number];

export const PLANT_STATUSES = ['registered', 'in_service', 'demobilised'] as const;
export type PlantStatus = (typeof PLANT_STATUSES)[number];

export const PLANT_ACTIONS = ['edit', 'move', 'demobilise', 'add_certificate'] as const;
export type PlantAction = (typeof PLANT_ACTIONS)[number];
