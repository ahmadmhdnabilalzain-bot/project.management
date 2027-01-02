/**
 * R-36 (design 3.3): whether a machine is covered by a certificate on a day. The only
 * implementation of the rule; everything that asks calls this. Pure: no database, no clock.
 */
import {
  PLANT_EXAMINATION_TYPES,
  type PlantCategory,
  type PlantCertificateState,
  type PlantCertificateStoredStatus,
  type PlantCertificateType,
  type PlantCertificationState,
} from '@pm/contracts';

/** The first expiry alert of design 3.3. */
export const EXPIRY_NOTICE_DAYS = 60;

/** Lifting machines, scaffolds and pressure vessels (Dubai Municipality safety guide 2-15). */
const CERTIFIED_CATEGORIES: readonly PlantCategory[] = [
  'tower_crane',
  'mobile_crane',
  'crawler_crane',
  'hoist',
  'mewp',
  'forklift',
  'pressure_vessel',
  'scaffold',
];

export const needsCertificate = (category: string): boolean =>
  CERTIFIED_CATEGORIES.includes(category as PlantCategory);

export interface CertificateFacts {
  readonly certificateType: PlantCertificateType;
  readonly status: PlantCertificateStoredStatus;
  readonly serialNoOnCertificate: string;
  readonly validFrom: string;
  readonly validTo: string;
}

const MS_PER_DAY = 86_400_000;
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / MS_PER_DAY);

export function certificateState(
  certificate: Pick<CertificateFacts, 'status' | 'validTo'>,
  today: string,
): PlantCertificateState {
  if (certificate.status !== 'verified') return certificate.status;
  if (certificate.validTo < today) return 'expired';
  return daysBetween(today, certificate.validTo) <= EXPIRY_NOTICE_DAYS ? 'expiring' : 'verified';
}

export interface Certification {
  readonly state: PlantCertificationState;
  /** The last day of the certificate that covers, or covered, the machine. */
  readonly validTo: string | null;
}

const latest = (certificates: readonly CertificateFacts[]) =>
  certificates.reduce<string | null>(
    (best, { validTo }) => (best === null || validTo > best ? validTo : best),
    null,
  );

export function certificationOf(
  asset: { readonly certRequired: boolean; readonly serialNo: string | null },
  certificates: readonly CertificateFacts[],
  today: string,
): Certification {
  if (!asset.certRequired) return { state: 'not_required', validTo: null };
  // A certificate of another serial number is another machine's (design 2.5).
  const own = certificates.filter(
    (one) =>
      one.serialNoOnCertificate === asset.serialNo &&
      PLANT_EXAMINATION_TYPES.includes(one.certificateType),
  );
  const verified = own.filter((one) => one.status === 'verified' && one.validFrom <= today);
  const until = latest(verified);
  if (until !== null && until >= today) {
    const covering = certificateState({ status: 'verified', validTo: until }, today);
    return { state: covering === 'expiring' ? 'expiring' : 'certified', validTo: until };
  }
  const waiting = own.some((one) => one.status === 'pending_verification' && one.validTo >= today);
  if (waiting) return { state: 'unverified', validTo: until };
  return { state: until === null ? 'missing' : 'expired', validTo: until };
}
