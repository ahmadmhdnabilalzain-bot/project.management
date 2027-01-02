import type {
  PlantCertificateState,
  PlantCertificationState,
  PlantCompany,
  PlantLocation,
} from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '../../components/ui';

/** A company's or a place's name in the reader's language, or the one it has. */
export function usePlantNames() {
  const { i18n } = useTranslation();
  const isArabic = i18n.resolvedLanguage === 'ar';
  return {
    company: (company: PlantCompany): string => (isArabic ? company.nameAr : null) ?? company.name,
    place: (place: PlantLocation): string => (isArabic ? place.nameAr : null) ?? place.nameEn,
  };
}

const TONES: Record<PlantCertificationState, BadgeTone> = {
  not_required: 'neutral',
  certified: 'success',
  expiring: 'warning',
  unverified: 'info',
  expired: 'danger',
  missing: 'danger',
};

export const CERTIFICATE_TONES: Record<PlantCertificateState, BadgeTone> = {
  pending_verification: 'info',
  verified: 'success',
  expiring: 'warning',
  expired: 'danger',
  rejected: 'danger',
  superseded: 'neutral',
};

/** Whether the machine may be worked as far as its certificates go, in words. */
export function CertificationBadge({ state }: { readonly state: PlantCertificationState }) {
  const { t } = useTranslation('plant');
  return <Badge tone={TONES[state]}>{t(`certification.${state}`)}</Badge>;
}
