import {
  EMERGENCY_PUBLIC_NUMBER_SOURCE,
  EMERGENCY_PUBLIC_NUMBERS,
  type EmergencyKind,
  type EmergencyPublicCode,
} from '@pm/contracts';

const LABELS: Record<EmergencyPublicCode, { readonly en: string; readonly ar: string }> = {
  uae_police: { en: 'Police', ar: 'الشرطة' },
  uae_ambulance: { en: 'Ambulance', ar: 'الإسعاف' },
  uae_civil_defence: { en: 'Civil Defence', ar: 'الدفاع المدني' },
};

/** The national number called first for each kind; a product suggestion until confirmed. */
export const SUGGESTED_LISTS: readonly (readonly [
  EmergencyKind,
  readonly EmergencyPublicCode[],
])[] = [
  ['fire', ['uae_civil_defence']],
  ['injury', ['uae_ambulance']],
  ['collapse', ['uae_civil_defence', 'uae_ambulance']],
  ['utility_strike', ['uae_civil_defence']],
  ['security', ['uae_police']],
];

export const suggestedExternals = () =>
  EMERGENCY_PUBLIC_NUMBERS.map(({ code, serviceKind }) => ({
    serviceKind,
    publicNumberCode: code,
    labelEn: LABELS[code].en,
    labelAr: LABELS[code].ar,
    verification: 'verified' as const,
    sourceUrl: EMERGENCY_PUBLIC_NUMBER_SOURCE.url,
    sourceCheckedOn: EMERGENCY_PUBLIC_NUMBER_SOURCE.checkedOn,
  }));
