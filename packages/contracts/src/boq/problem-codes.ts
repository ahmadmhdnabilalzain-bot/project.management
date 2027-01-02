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
  /** The contract is not one your company takes part in. */
  boqContractInvalid: 'BOQ_CONTRACT_INVALID',
} as const;

export type BoqProblemCode = (typeof BOQ_PROBLEM_CODES)[keyof typeof BOQ_PROBLEM_CODES];

export const BOQ_PROBLEM_STATUS: Readonly<Record<BoqProblemCode, number>> = Object.fromEntries(
  Object.values(BOQ_PROBLEM_CODES).map((code) => [code, 422]),
) as Record<BoqProblemCode, number>;
