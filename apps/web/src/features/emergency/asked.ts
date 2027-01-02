import type {
  EmergencyEntryView,
  EmergencyExternalView,
  EmergencyKind,
  EmergencyPlanView,
} from '@pm/contracts';

type Plan = NonNullable<EmergencyPlanView['plan']>;

/** What the open dialog is for, with the record as it stood when the dialog opened. */
export type Asked =
  | {
      readonly kind: 'line';
      readonly emergencyKind: EmergencyKind;
      readonly entry?: EmergencyEntryView | undefined;
    }
  | { readonly kind: 'retireLine'; readonly entryId: string }
  | { readonly kind: 'site'; readonly plan: Plan }
  | { readonly kind: 'service'; readonly service?: EmergencyExternalView | undefined }
  | { readonly kind: 'retireService'; readonly contactId: string };

/**
 * The same question about the record as it stands now: used after a save was refused because
 * somebody else changed it, so that the form shows their change before it is saved over.
 */
export function refreshed(asked: Asked, view: EmergencyPlanView): Asked {
  switch (asked.kind) {
    case 'line': {
      const entry = view.entries.find(({ id }) => id === asked.entry?.id);
      return entry ? { ...asked, entry } : asked;
    }
    case 'service': {
      const service = view.externals.find(({ id }) => id === asked.service?.id);
      return service ? { ...asked, service } : asked;
    }
    case 'site':
      return view.plan ? { ...asked, plan: view.plan } : asked;
    default:
      return asked;
  }
}
