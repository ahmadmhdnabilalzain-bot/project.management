/** Problem codes of the bill of quantities. Each is `422`. */
export const BOQ_PROBLEM_CODES = {
  /** The file was refused as a whole, or a row of it; `errors[]` names each row and column. */
  boqImportRefused: 'BOQ_IMPORT_REFUSED',
  /** Another item of the revision has this number. */
  boqItemNoTaken: 'BOQ_ITEM_NO_TAKEN',
  /** The revision holds as many items as it may. */
  boqFull: 'BOQ_FULL',
  /** A rate on a sum, or a sum on a measured item; or a quantity other than one on a sum. */
  boqKindMismatch: 'BOQ_KIND_MISMATCH',
  /** A quantity times a rate is past the largest amount the product holds. */
  boqAmountTooLarge: 'BOQ_AMOUNT_TOO_LARGE',
  /** Only a draft is changed or sent. */
  boqRevisionNotDraft: 'BOQ_REVISION_NOT_DRAFT',
  /** A new revision is opened from one that was returned. */
  boqRevisionNotReturned: 'BOQ_REVISION_NOT_RETURNED',
  /** A bill with no items is not sent. */
  boqEmpty: 'BOQ_EMPTY',
  /** Only a bill under a main contract goes to the client and the consultants. */
  boqNoReview: 'BOQ_NO_REVIEW',
  /** Nobody of the consultant or of the employer can take a step of the review. */
  boqNoReviewer: 'BOQ_NO_REVIEWER',
  /** Every comment is answered before the next revision is sent. */
  boqCommentsOpen: 'BOQ_COMMENTS_OPEN',
  /** A comment is raised on the revision under review. */
  boqRevisionNotSubmitted: 'BOQ_REVISION_NOT_SUBMITTED',
  /** The comment does not wait for this. */
  boqCommentTurn: 'BOQ_COMMENT_TURN',
  /** An answer the consultant reads holds no amount. */
  boqAnswerHasAmount: 'BOQ_ANSWER_HAS_AMOUNT',
  /** A length or an area on a page with no scale yet. */
  boqNoScale: 'BOQ_NO_SCALE',
  /** The points make no measurement: too few, crossing themselves, or enclosing nothing. */
  boqBadOutline: 'BOQ_BAD_OUTLINE',
  /** The page has no such size, or the points lie outside it. */
  boqOffSheet: 'BOQ_OFF_SHEET',
  /** The page holds as many measurements as it may. */
  boqSheetFull: 'BOQ_SHEET_FULL',
  /** The measured unit does not fit the unit of the item, or more is deducted than measured. */
  boqUnitMismatch: 'BOQ_UNIT_MISMATCH',
  /** The contract is not one your company takes part in. */
  boqContractInvalid: 'BOQ_CONTRACT_INVALID',
} as const;

export type BoqProblemCode = (typeof BOQ_PROBLEM_CODES)[keyof typeof BOQ_PROBLEM_CODES];

export const BOQ_PROBLEM_STATUS: Readonly<Record<BoqProblemCode, number>> = Object.fromEntries(
  Object.values(BOQ_PROBLEM_CODES).map((code) => [code, 422]),
) as Record<BoqProblemCode, number>;
