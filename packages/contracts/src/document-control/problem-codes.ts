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
  /** A check of the files set to `block` failed. `errors[]` names each file and check. */
  preSubmissionCheckFailed: 'PRE_SUBMISSION_CHECK_FAILED',
  routeUnresolved: 'ROUTE_UNRESOLVED',
  /** A specification submittal names a section the project's index does not have. */
  specSectionUnknown: 'SPEC_SECTION_UNKNOWN',
  /** The index already has a section with this number. */
  specSectionDuplicate: 'SPEC_SECTION_DUPLICATE',
  submittalDrawingNotConverted: 'SUBMITTAL_DRAWING_NOT_CONVERTED',
  /** Nothing is sent to a subcontractor before the consultant's answer has come back. */
  answerNotReturned: 'ANSWER_NOT_RETURNED',
  answerSuperseded: 'ANSWER_SUPERSEDED',
  /** The company of the contact has no login-less place on the project, or the work is not its own. */
  notSubcontractorWork: 'NOT_SUBCONTRACTOR_WORK',
  /** The contact still waits for a second person, or is retired. */
  contactUnconfirmed: 'CONTACT_UNCONFIRMED',
  /** The caller's company already holds this address. */
  contactAddressInUse: 'CONTACT_ADDRESS_IN_USE',
  /** The address typed to confirm is not the one that was added. */
  contactAddressMismatch: 'CONTACT_ADDRESS_MISMATCH',
  /** Whoever adds a contact does not confirm it. */
  contactSecondPerson: 'CONTACT_SECOND_PERSON',
  /** Only the stamped files and the review sheet of the revision can be sent, once ready. */
  fileNotSendable: 'FILE_NOT_SENDABLE',
  /** The files together are too large for an email. `errors[]` names each. */
  attachmentsTooLarge: 'ATTACHMENTS_TOO_LARGE',
  /** The installation holds no key to seal addresses with. */
  sendingNotSetUp: 'SENDING_NOT_SET_UP',
  /** The record already has a pin on this drawing. */
  pinAlreadyPlaced: 'PIN_ALREADY_PLACED',
  /** Pins are placed on the current published revision of a drawing only. */
  pinNotCurrentRevision: 'PIN_NOT_CURRENT_REVISION',
  /** A decision takes changes only as a draft or when returned. */
  /** A variation, a deviation or a claim is never the source of a decision. */
  /** The kind of record cannot be linked to a decision. */
  /** A date typed by a person says why. */
  /** A priced file belongs to a variation, not to a decision. */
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
  PRE_SUBMISSION_CHECK_FAILED: 422,
  ROUTE_UNRESOLVED: 422,
  SPEC_SECTION_UNKNOWN: 422,
  SPEC_SECTION_DUPLICATE: 422,
  SUBMITTAL_COPY_REFUSED: 422,
  SUBMITTAL_DRAWING_NOT_CONVERTED: 422,
  ANSWER_NOT_RETURNED: 422,
  ANSWER_SUPERSEDED: 422,
  NOT_SUBCONTRACTOR_WORK: 422,
  CONTACT_UNCONFIRMED: 422,
  CONTACT_ADDRESS_IN_USE: 422,
  CONTACT_ADDRESS_MISMATCH: 422,
  CONTACT_SECOND_PERSON: 422,
  FILE_NOT_SENDABLE: 422,
  ATTACHMENTS_TOO_LARGE: 422,
  SENDING_NOT_SET_UP: 422,
};
