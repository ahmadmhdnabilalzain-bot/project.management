/** The closed value lists and bounds of the bill of quantities (`docs/design/bill-of-quantities.md`). */
export const BOQ_ITEM_KINDS = ['measured', 'lump_sum', 'provisional'] as const;
export type BoqItemKind = (typeof BOQ_ITEM_KINDS)[number];

/** Only a draft changes. A bill has at most one draft. */
export const BOQ_REVISION_STATUSES = [
  'draft',
  'submitted',
  'returned',
  'approved',
  'superseded',
] as const;
export type BoqRevisionStatus = (typeof BOQ_REVISION_STATUSES)[number];

/** What a reviewer may decide on a bill; the employer takes the first and third. */
export const BOQ_OUTCOMES = [
  'approved',
  'approved_with_comments',
  'revise_and_resubmit',
  'rejected',
] as const;
export type BoqOutcome = (typeof BOQ_OUTCOMES)[number];

/** A comment waits for its answer, then for the reviewer; sent back, it is open again. */
export const BOQ_COMMENT_STATUSES = ['open', 'answered', 'closed'] as const;
export type BoqCommentStatus = (typeof BOQ_COMMENT_STATUSES)[number];
export const BOQ_COMMENT_MAX = 2000;

/** What the caller may do to a bill now. The screens show these and nothing else. */
export const BOQ_ACTIONS = [
  'edit',
  'import',
  'view_price',
  'edit_price',
  'submit',
  'revise',
  'comment',
] as const;
export type BoqAction = (typeof BOQ_ACTIONS)[number];

/** What a unit of an item is built from. Wastage is a material's, burden is labour's. */
export const BOQ_COMPONENT_KINDS = ['labour', 'material', 'plant', 'subcontract'] as const;
export type BoqComponentKind = (typeof BOQ_COMPONENT_KINDS)[number];
export const BOQ_COMPONENTS_WITH_UPLIFT: readonly BoqComponentKind[] = ['labour', 'material'];
export const BOQ_COMPONENTS_MAX = 100;
export const BOQ_COMPONENT_NAME_MAX = 200;
/** One thousand per cent, in basis points. */
export const BOQ_UPLIFT_MAX_BP = 100_000;

/** Release 2 accepts one currency (glossary C-33). */
export const BOQ_CURRENCY = 'AED';

export const BOQ_LIST_MAX = 200;
export const BOQ_ITEM_PAGE = 200;
export const BOQ_ITEMS_MAX = 20_000;
export const BOQ_TITLE_MAX = 200;
export const BOQ_ITEM_NO_MAX = 40;
export const BOQ_UNIT_MAX = 20;
export const BOQ_DESCRIPTION_MAX = 2000;
/** Held under the body limit of the API, as the structure import is. */
export const BOQ_FILE_MAX_BYTES = 700 * 1024;
export const BOQ_FAULTS_MAX = 200;
/** Fits a JavaScript number exactly. */
export const BOQ_MINOR_MAX = 9_000_000_000_000_000;
