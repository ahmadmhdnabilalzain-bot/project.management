import type { DeviationCategory, DeviationDetail, DeviationSeverity } from '@pm/contracts';

export interface DraftValues {
  readonly contractId: string;
  readonly sourceKind: string;
  readonly titleEn: string;
  readonly titleAr: string;
  readonly description: string;
  readonly category: DeviationCategory | '';
  readonly severity: DeviationSeverity | '';
  readonly clause: string;
  readonly discipline: string;
  readonly affects: boolean;
}

export const draftValues = (deviation: DeviationDetail | undefined): DraftValues => ({
  contractId: deviation?.contractId ?? '',
  sourceKind: deviation?.sourceKind ?? '',
  titleEn: deviation?.titleEn ?? '',
  titleAr: deviation?.titleAr ?? '',
  description: deviation?.description ?? '',
  category: deviation?.category ?? '',
  severity: deviation?.severity ?? '',
  clause: deviation?.specSectionRef ?? '',
  discipline: deviation?.disciplineCode ?? '',
  affects: deviation?.affectsAuthorityApproval ?? false,
});

export type DraftErrors = Partial<
  Record<
    'contractId' | 'sourceKind' | 'titleEn' | 'category' | 'severity' | 'discipline',
    'required' | 'title' | 'discipline'
  >
>;

/** What the form cannot send, by field, as keys of `formError`. A change keeps its kind. */
export function draftErrors(values: DraftValues, isNew: boolean): DraftErrors {
  return {
    ...(isNew && values.contractId === '' ? { contractId: 'required' } : {}),
    ...(isNew && values.sourceKind === '' ? { sourceKind: 'required' } : {}),
    ...(values.titleEn.trim() === '' && values.titleAr.trim() === '' ? { titleEn: 'title' } : {}),
    ...(values.category === '' ? { category: 'required' } : {}),
    ...(values.severity === '' ? { severity: 'required' } : {}),
    ...(/^[A-Za-z0-9_-]{0,32}$/.test(values.discipline.trim()) ? {} : { discipline: 'discipline' }),
  };
}

const optional = (text: string): string | null => (text.trim() === '' ? null : text.trim());

/** What both a new finding and a change send, once the form has no error. */
export const draftBody = (
  values: DraftValues,
  category: DeviationCategory,
  severity: DeviationSeverity,
) => ({
  titleEn: optional(values.titleEn),
  titleAr: optional(values.titleAr),
  description: values.description.trim(),
  lang: values.titleEn.trim() === '' ? ('ar' as const) : ('en' as const),
  category,
  severity,
  specSectionRef: optional(values.clause),
  affectsAuthorityApproval: values.affects,
  disciplineCode: optional(values.discipline),
});
