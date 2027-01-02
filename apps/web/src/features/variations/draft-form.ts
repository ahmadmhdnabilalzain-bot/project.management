import { VARIATION_MAX_DAYS, type VariationCause, type VariationDetail } from '@pm/contracts';

export interface DraftValues {
  readonly contractId: string;
  readonly titleEn: string;
  readonly titleAr: string;
  readonly description: string;
  readonly cause: VariationCause | '';
  readonly days: string;
  readonly discipline: string;
  readonly affects: boolean;
}

export const draftValues = (variation: VariationDetail | undefined): DraftValues => ({
  contractId: variation?.contractId ?? '',
  titleEn: variation?.titleEn ?? '',
  titleAr: variation?.titleAr ?? '',
  description: variation?.description ?? '',
  cause: variation?.cause ?? '',
  days: variation?.timeEffectDaysClaimed?.toString() ?? '',
  discipline: variation?.disciplineCode ?? '',
  affects: variation?.affectsCompletion ?? false,
});

export type DraftErrors = Partial<
  Record<'contractId' | 'titleEn' | 'cause' | 'days' | 'discipline', string>
>;

/** What the form cannot send, by field, as keys of `formError`. */
export function draftErrors(values: DraftValues): DraftErrors {
  const days = Number(values.days);
  const isDays = Number.isInteger(days) && days >= 0 && days <= VARIATION_MAX_DAYS;
  return {
    ...(values.contractId === '' ? { contractId: 'required' } : {}),
    ...(values.titleEn.trim() === '' && values.titleAr.trim() === '' ? { titleEn: 'title' } : {}),
    ...(values.cause === '' ? { cause: 'required' } : {}),
    ...(values.days.trim() === '' || isDays ? {} : { days: 'days' }),
    ...(/^[A-Za-z0-9_-]{0,32}$/.test(values.discipline.trim()) ? {} : { discipline: 'discipline' }),
  };
}

const optional = (text: string): string | null => (text.trim() === '' ? null : text.trim());

/** What both a new draft and a change send. `cause` is set once the form has no error. */
export const draftBody = (values: DraftValues, cause: VariationCause) => ({
  titleEn: optional(values.titleEn),
  titleAr: optional(values.titleAr),
  description: values.description.trim(),
  lang: values.titleEn.trim() === '' ? ('ar' as const) : ('en' as const),
  cause,
  timeEffectDaysClaimed: values.days.trim() === '' ? null : Number(values.days),
  affectsCompletion: values.affects,
  disciplineCode: optional(values.discipline),
});
