import {
  EMERGENCY_KINDS,
  type EmergencyEntryView,
  type EmergencyKind,
  type EmergencyPlanView,
} from '@pm/contracts';

/**
 * What a site kiosk may show to whoever stands in front of it (design section 7). Built field by
 * field, so that a new field of the tree never reaches a kiosk by itself.
 *
 * No route serves it yet: a signed device read needs a protocol of its own (kiosk slice EM4).
 */
export interface KioskLine {
  readonly labelEn: string | null;
  readonly labelAr: string | null;
  readonly phone: string | null;
  readonly instructionEn: string | null;
  readonly instructionAr: string | null;
  readonly unverified: boolean;
  /** Only where whoever keeps the plan said this name may be shown to the crowd. */
  readonly name: string | null;
}

export type KioskProjection = Readonly<Record<EmergencyKind, readonly KioskLine[]>>;

const line = (entry: EmergencyEntryView): KioskLine => ({
  labelEn: entry.labelEn,
  labelAr: entry.labelAr,
  phone: entry.phone,
  instructionEn: entry.instructionEn,
  instructionAr: entry.instructionAr,
  unverified: entry.verification === 'unverified',
  name: entry.showNameOnKiosk ? entry.name : null,
});

export function kioskProjection({ entries }: Pick<EmergencyPlanView, 'entries'>): KioskProjection {
  return Object.fromEntries(
    EMERGENCY_KINDS.map((kind) => [
      kind,
      entries.filter((entry) => entry.emergencyKind === kind).map(line),
    ]),
  ) as Record<EmergencyKind, KioskLine[]>;
}
