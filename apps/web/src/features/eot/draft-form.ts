import type {
  BlockerCauseClass,
  EarlyWarningRecipient,
  EotClaimDetail,
  EotNeutralCause,
} from '@pm/contracts';

export interface DraftValues {
  readonly contractId: string;
  readonly titleEn: string;
  readonly titleAr: string;
  readonly causeParty: BlockerCauseClass | '';
  readonly neutralCause: EotNeutralCause | '';
  readonly daysClaimed: string;
  readonly entitlement: string;
  readonly climatic: string;
  readonly hasCost: boolean;
  readonly noticeServedOn: string;
  readonly noticeServedTo: EarlyWarningRecipient | '';
  readonly noticeClause: string;
}

export const draftValues = (claim: EotClaimDetail | undefined): DraftValues => ({
  contractId: claim?.contractId ?? '',
  titleEn: claim?.titleEn ?? '',
  titleAr: claim?.titleAr ?? '',
  causeParty: claim?.causeParty ?? '',
  neutralCause: claim?.neutralCause ?? '',
  daysClaimed: claim?.daysClaimed?.toString() ?? '',
  entitlement: claim?.entitlementClauseRef ?? '',
  climatic: claim?.climaticDataRef ?? '',
  hasCost: claim?.hasCost ?? false,
  noticeServedOn: claim?.noticeServedOn ?? '',
  noticeServedTo: claim?.noticeServedTo ?? '',
  noticeClause: claim?.noticeClauseRef ?? '',
});

export type DraftErrors = Partial<
  Record<
    'contractId' | 'titleEn' | 'causeParty' | 'neutralCause' | 'daysClaimed' | 'noticeServedOn',
    'required' | 'title' | 'days' | 'notice'
  >
>;

/** Whole days; an empty field is no figure yet. `undefined` is a text that is no number of days. */
export function dayCount(text: string): number | null | undefined {
  const typed = text.trim();
  if (typed === '') return null;
  return /^\d{1,5}$/.test(typed) ? Number(typed) : undefined;
}

/** What the form cannot send, by field, as keys of `formError`. A notice is recorded on a change. */
export function draftErrors(values: DraftValues, isNew: boolean): DraftErrors {
  const noticeIncomplete =
    !isNew &&
    values.noticeServedOn !== '' &&
    (values.noticeServedTo === '' || values.noticeClause.trim() === '');
  return {
    ...(isNew && values.contractId === '' ? { contractId: 'required' } : {}),
    ...(values.titleEn.trim() === '' && values.titleAr.trim() === '' ? { titleEn: 'title' } : {}),
    ...(values.causeParty === '' ? { causeParty: 'required' } : {}),
    ...(values.causeParty === 'neutral' && values.neutralCause === ''
      ? { neutralCause: 'required' }
      : {}),
    ...(dayCount(values.daysClaimed) === undefined ? { daysClaimed: 'days' } : {}),
    ...(noticeIncomplete ? { noticeServedOn: 'notice' } : {}),
  };
}

const optional = (text: string): string | null => (text.trim() === '' ? null : text.trim());

/** What both a new claim and a change send, once the form has no error. */
export const claimBody = (values: DraftValues, causeParty: BlockerCauseClass) => ({
  titleEn: optional(values.titleEn),
  titleAr: optional(values.titleAr),
  causeParty,
  neutralCause: causeParty === 'neutral' && values.neutralCause !== '' ? values.neutralCause : null,
  daysClaimed: dayCount(values.daysClaimed) ?? null,
  entitlementClauseRef: optional(values.entitlement),
  climaticDataRef: optional(values.climatic),
  hasCost: values.hasCost,
});

export const noticeBody = (values: DraftValues) => ({
  noticeServedOn: optional(values.noticeServedOn),
  noticeServedTo: values.noticeServedTo === '' ? null : values.noticeServedTo,
  noticeClauseRef: optional(values.noticeClause),
});
