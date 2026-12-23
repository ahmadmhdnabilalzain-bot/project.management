/**
 * Problem codes that document control owns (`docs/api/conventions.md` §6.3 and design 02 §5.2).
 * Each is `422` with the code as the top-level `code` (leader ruling R3), and has one owner: no
 * other module redefines it. The slice that first raises a code adds its tests and its EN and AR
 * titles; this file only reserves the names and statuses so two slices cannot claim one code.
 */
export const DOCUMENT_CONTROL_PROBLEM_CODES = {
  /** Files on the record have no classification, so the action cannot proceed. `params`: `submittalId`, `revisionNo`, `unclassifiedCount`. */
  filesUnclassified: 'FILES_UNCLASSIFIED',
  /** The classification can no longer be changed in the record's current stage. `params`: `submittalId`, `documentVersionId`. */
  classificationLocked: 'CLASSIFICATION_LOCKED',
  /** A review action needs a company stamp that is not present. `params`: `submittalId`, `revisionNo`, `stepKey`. */
  reviewStampRequired: 'REVIEW_STAMP_REQUIRED',
  /**
   * A revision cannot be submitted while comment actions are open (`params.openCount`), nor a shop
   * or as-built drawing published without the approval behind it (design 02 §3.2).
   */
  resubmissionActionsOpen: 'RESUBMISSION_ACTIONS_OPEN',
  /** The approved submittal behind a sheet names another drawing number. */
  drawingReferenceMismatch: 'DRAWING_REFERENCE_MISMATCH',
  /** A file of the revision is still uploading or being scanned. `params`: `submittalId`, `revisionNo`. */
  submittalFilesNotReady: 'SUBMITTAL_FILES_NOT_READY',
  /** The revision before this one is still in review. `params`: `submittalId`, `revisionNo`. */
  revisionInReview: 'REVISION_IN_REVIEW',
  /** A submit of a draft that lacks required fields or files. `errors[]` names each one. */
  /** A step of the review would have nobody to take it. The detail names the company and the right. */
  submittalNoReviewer: 'SUBMITTAL_NO_REVIEWER',
  /** The copy a reviewer reads is still being made. `errors[]` names each file. */
  submittalCopyNotReady: 'SUBMITTAL_COPY_NOT_READY',
  /** A file cannot be prepared for review. `errors[]` names each file and why. */
  submittalCopyRefused: 'SUBMITTAL_COPY_REFUSED',
  /** The record already has a pin on this drawing. */
  pinAlreadyPlaced: 'PIN_ALREADY_PLACED',
  /** Pins are placed on the current published revision of a drawing only. */
  pinNotCurrentRevision: 'PIN_NOT_CURRENT_REVISION',
} as const;

export type DocumentControlProblemCode =
  (typeof DOCUMENT_CONTROL_PROBLEM_CODES)[keyof typeof DOCUMENT_CONTROL_PROBLEM_CODES];

/** The HTTP status of each code. All are business-rule failures, so 422 (R3). */
export const DOCUMENT_CONTROL_PROBLEM_STATUS: Readonly<Record<DocumentControlProblemCode, 422>> = {
  FILES_UNCLASSIFIED: 422,
  CLASSIFICATION_LOCKED: 422,
  REVIEW_STAMP_REQUIRED: 422,
  RESUBMISSION_ACTIONS_OPEN: 422,
  DRAWING_REFERENCE_MISMATCH: 422,
  SUBMITTAL_FILES_NOT_READY: 422,
  REVISION_IN_REVIEW: 422,
  SUBMITTAL_NO_REVIEWER: 422,
  PIN_ALREADY_PLACED: 422,
  PIN_NOT_CURRENT_REVISION: 422,
  SUBMITTAL_COPY_NOT_READY: 422,
  SUBMITTAL_COPY_REFUSED: 422,
};
