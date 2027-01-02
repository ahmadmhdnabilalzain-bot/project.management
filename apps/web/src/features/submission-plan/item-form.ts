import type { SaveSubmissionPlanItem, SubmissionPlanItem, SubmittalKind } from '@pm/contracts';

export interface ItemValues {
  readonly kind: SubmittalKind | '';
  readonly titleEn: string;
  readonly titleAr: string;
  readonly systemId: string;
  readonly subcontractorOrgId: string;
  readonly plannedSubmitDate: string;
  readonly reviewDays: string;
  readonly leadTimeDays: string;
  readonly requiredOnSiteDate: string;
  readonly submittalId: string;
}

export const valuesOf = (item: SubmissionPlanItem | undefined): ItemValues => ({
  kind: item?.kind ?? '',
  titleEn: item?.titleEn ?? '',
  titleAr: item?.titleAr ?? '',
  systemId: item?.systemId ?? '',
  subcontractorOrgId: item?.subcontractorOrgId ?? '',
  plannedSubmitDate: item?.plannedSubmitDate ?? '',
  reviewDays: item === undefined ? '' : String(item.reviewDays),
  leadTimeDays: item === undefined ? '' : String(item.leadTimeDays),
  requiredOnSiteDate: item?.requiredOnSiteDate ?? '',
  submittalId: item?.submittalId ?? '',
});

export type ItemErrors = Partial<Record<keyof ItemValues, 'required' | 'reviewDays' | 'leadTime'>>;

const isWholeBetween = (text: string, least: number, most: number) => {
  const number = Number(text);
  return Number.isInteger(number) && number >= least && number <= most;
};

/** What the form cannot send, by field. Days left empty take the default of the server. */
export function errorsOf(values: ItemValues): ItemErrors {
  const errors: ItemErrors = {};
  for (const field of ['kind', 'titleEn', 'titleAr', 'plannedSubmitDate'] as const) {
    if (values[field].trim() === '') errors[field] = 'required';
  }
  if (values.reviewDays !== '' && !isWholeBetween(values.reviewDays, 1, 90)) {
    errors.reviewDays = 'reviewDays';
  }
  if (values.leadTimeDays !== '' && !isWholeBetween(values.leadTimeDays, 0, 730)) {
    errors.leadTimeDays = 'leadTime';
  }
  return errors;
}

/** The row as the server takes it; `submittalId` is sent with a change only. */
export function bodyOf(values: ItemValues & { kind: SubmittalKind }): SaveSubmissionPlanItem {
  const chosen = (text: string) => (text === '' ? null : text);
  return {
    kind: values.kind,
    titleEn: values.titleEn.trim(),
    titleAr: values.titleAr.trim(),
    systemId: chosen(values.systemId),
    subcontractorOrgId: chosen(values.subcontractorOrgId),
    plannedSubmitDate: values.plannedSubmitDate,
    ...(values.reviewDays === '' ? {} : { reviewDays: Number(values.reviewDays) }),
    leadTimeDays: Number(values.leadTimeDays),
    requiredOnSiteDate: chosen(values.requiredOnSiteDate),
    submittalId: chosen(values.submittalId),
  };
}
