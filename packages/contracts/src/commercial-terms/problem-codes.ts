/** Problem codes of contract terms and notices. Each is `422`. */
export const COMMERCIAL_TERMS_PROBLEM_CODES = {
  /** The notice was answered or withdrawn: its record is closed. */
  noticeClosed: 'CONTRACT_NOTICE_CLOSED',
  /** The reply or the withdrawal is dated before the notice was served. */
  noticeClosedBeforeServed: 'CONTRACT_NOTICE_CLOSED_BEFORE_SERVED',
  /** A notice is served on other companies of the same contract only. */
  noticeRecipient: 'CONTRACT_NOTICE_RECIPIENT',
  /** The named period has no term in force on the day the notice was served. */
  noticeTermMissing: 'CONTRACT_NOTICE_TERM_MISSING',
} as const;

export type CommercialTermsProblemCode =
  (typeof COMMERCIAL_TERMS_PROBLEM_CODES)[keyof typeof COMMERCIAL_TERMS_PROBLEM_CODES];

export const COMMERCIAL_TERMS_PROBLEM_STATUS: Readonly<Record<CommercialTermsProblemCode, number>> =
  Object.fromEntries(
    Object.values(COMMERCIAL_TERMS_PROBLEM_CODES).map((code) => [code, 422]),
  ) as Record<CommercialTermsProblemCode, number>;
