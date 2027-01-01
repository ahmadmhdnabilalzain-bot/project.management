import {
  CUSTODY_ENDING_KINDS,
  custodyEventRequestSchema,
  type CustodyEventKind,
  type CustodyEventRequest,
} from '@pm/contracts';
import { errorOf, type SampleError } from '../sample-form';

export const CUSTODY_FIELDS = [
  'eventKind',
  'placeKind',
  'placeText',
  'holderOrganisationId',
  'note',
] as const;
export type CustodyField = (typeof CUSTODY_FIELDS)[number];
export type CustodyValues = Record<CustodyField, string>;
export type CustodyErrors = Partial<Record<CustodyField, SampleError>>;

export const EMPTY_CUSTODY: CustodyValues = {
  eventKind: 'moved',
  placeKind: '',
  placeText: '',
  holderOrganisationId: '',
  note: '',
};

/** A sample that is used up, thrown away or lost has no place. */
export const isEnding = (kind: string): boolean =>
  CUSTODY_ENDING_KINDS.includes(kind as CustodyEventKind);

export function checkCustody(
  values: CustodyValues,
):
  | { readonly request: CustodyEventRequest; readonly errors?: undefined }
  | { readonly request?: undefined; readonly errors: CustodyErrors } {
  const gone = isEnding(values.eventKind);
  const checked = custodyEventRequestSchema.safeParse({
    eventKind: values.eventKind,
    placeKind: gone || values.placeKind === '' ? null : values.placeKind,
    placeText: gone || values.placeText.trim() === '' ? null : values.placeText,
    holderOrganisationId: values.holderOrganisationId,
    note: values.note.trim() === '' ? null : values.note,
  });
  if (checked.success) return { request: checked.data };
  const errors: CustodyErrors = {};
  for (const issue of checked.error.issues) {
    const field = issue.path[0] as CustodyField;
    errors[field] ??= errorOf(issue, values[field]);
  }
  return { errors };
}
