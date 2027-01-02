/**
 * R-36 (design 3.3): whether a machine is covered by a certificate on a day. The only
 * implementation of the rule; everything that asks calls this. Pure: no database, no clock.
 */
import {
  PLANT_EXAMINATIONS,
  type PlantCategory,
  type PlantCertificateState,
  type PlantCertificateStoredStatus,
  type PlantCertificateType,
  type PlantCertificationState,
} from '@pm/contracts';

/** The first expiry alert of design 3.3. */
export const EXPIRY_NOTICE_DAYS = 60;

export const needsCertificate = (category: PlantCategory): boolean =>
  PLANT_EXAMINATIONS[category] !== undefined;

export interface CertificateFacts {
  readonly id: string;
  readonly certificateType: PlantCertificateType;
  readonly status: PlantCertificateStoredStatus;
  readonly serialNoOnCertificate: string;
  readonly validFrom: string;
  readonly validTo: string;
}

const MS_PER_DAY = 86_400_000;
export const daysBetween = (from: string, to: string) =>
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
  certificates.reduce<CertificateFacts | null>(
    (best, one) => (best === null || one.validTo > best.validTo ? one : best),
    null,
  );

/**
 * The certificates that were confirmed and in force on `date`. A replaced one still answers for
 * the days before its successor began: a timesheet asks about last month.
 */
function confirmedOn(own: readonly CertificateFacts[], date: string): CertificateFacts[] {
  const replacedLater = (old: CertificateFacts) =>
    own.some(
      (one) =>
        one.status === 'verified' &&
        one.certificateType === old.certificateType &&
        one.validFrom > date,
    );
  return own.filter(
    (one) =>
      one.validFrom <= date &&
      (one.status === 'verified' || (one.status === 'superseded' && replacedLater(one))),
  );
}

/** The state on a day, and the certificate that covers the machine on it. */
function assess(
  asset: {
    readonly category: PlantCategory;
    readonly certRequired: boolean;
    readonly serialNo: string | null;
  },
  certificates: readonly CertificateFacts[],
  date: string,
): Certification & { readonly certificateId: string | null } {
  if (!asset.certRequired) return { state: 'not_required', validTo: null, certificateId: null };
  // A certificate of another serial number is another machine's (design 2.5), and one of another
  // kind of examination says nothing about this machine.
  const accepted = PLANT_EXAMINATIONS[asset.category] ?? [];
  const own = certificates.filter(
    (one) => one.serialNoOnCertificate === asset.serialNo && accepted.includes(one.certificateType),
  );
  const last = latest(confirmedOn(own, date));
  const until = last?.validTo ?? null;
  if (last !== null && last.validTo >= date) {
    const covering = certificateState({ status: 'verified', validTo: last.validTo }, date);
    const state = covering === 'expiring' ? 'expiring' : 'certified';
    return { state, validTo: until, certificateId: last.id };
  }
  const waiting = own.some((one) => one.status === 'pending_verification' && one.validTo >= date);
  const state = waiting ? 'unverified' : until === null ? 'missing' : 'expired';
  return { state, validTo: until, certificateId: null };
}

export function certificationOf(
  asset: Parameters<typeof assess>[0],
  certificates: readonly CertificateFacts[],
  today: string,
): Certification {
  const { state, validTo } = assess(asset, certificates, today);
  return { state, validTo };
}

export type Eligibility =
  | {
      readonly ok: true;
      readonly reason: null;
      readonly certificateId: string | null;
      readonly validTo: string | null;
    }
  | {
      readonly ok: false;
      readonly reason: 'missing' | 'expired' | 'unverified';
      readonly certificateId: null;
      readonly validTo: string | null;
    };

/** Design 3.3: whether the machine may be used on `date` as far as its certificates go. */
export function eligibilityOf(
  asset: Parameters<typeof assess>[0],
  certificates: readonly CertificateFacts[],
  date: string,
): Eligibility {
  const { state, validTo, certificateId } = assess(asset, certificates, date);
  if (state === 'missing' || state === 'expired' || state === 'unverified') {
    return { ok: false, reason: state, certificateId: null, validTo };
  }
  return { ok: true, reason: null, certificateId, validTo };
}
