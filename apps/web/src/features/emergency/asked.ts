import type { EmergencyEntryView, EmergencyExternalView, EmergencyKind } from '@pm/contracts';

/** What the open dialog is for. */
export type Asked =
  | {
      readonly kind: 'line';
      readonly emergencyKind: EmergencyKind;
      readonly entry?: EmergencyEntryView;
    }
  | { readonly kind: 'retireLine'; readonly entryId: string }
  | { readonly kind: 'site' }
  | { readonly kind: 'service'; readonly service?: EmergencyExternalView }
  | { readonly kind: 'retireService'; readonly contactId: string };
