import { z } from 'zod';

/**
 * Stable, machine-readable error catalogue (docs/ENGINEERING_STANDARDS.md §5).
 * The same condition always yields the same code. Add codes here, never inline.
 */
export const PROBLEM_CODES = {
  badRequest: 'BAD_REQUEST',
  validationFailed: 'VALIDATION_FAILED',
  /** 400: a route that requires an `Idempotency-Key` header got none (docs/api/conventions.md section 4.2). */
  idempotencyKeyRequired: 'IDEMPOTENCY_KEY_REQUIRED',
  /** 400: the `Idempotency-Key` header is malformed (section 4.1). */
  idempotencyKeyInvalid: 'IDEMPOTENCY_KEY_INVALID',
  /** 422: the project's stage does not allow this kind of write yet, or any more. */
  stageGateClosed: 'STAGE_GATE_CLOSED',
  /** 422: the project cannot make this stage move (tender design section 7). */
  stageTransitionBlocked: 'STAGE_TRANSITION_BLOCKED',
  /** 422: the tender is past draft, so its package no longer changes. */
  tenderNotDraft: 'TENDER_NOT_DRAFT',
  /** 422: something an issue needs is missing from the tender; the fields name what. */
  tenderPackageEmpty: 'TENDER_PACKAGE_EMPTY',
  /** 422: a drawing revision that is not published as issued for tender. */
  itemNotIssuedForTender: 'ITEM_NOT_ISSUED_FOR_TENDER',
  /** 422: an id in the request body names something that is missing or hidden for this tenant. */
  referenceInvalid: 'REFERENCE_INVALID',
  /** 422: the project has no code yet, so its records cannot be numbered (`NumberingService`). */
  projectCodeMissing: 'PROJECT_CODE_MISSING',
  /** 422: a number pattern is outside the closed grammar (spec 02 section 4.2). */
  numberingPatternInvalid: 'NUMBERING_PATTERN_INVALID',
  /** 422: the document type does not apply to this subject or row (staff documents). */
  documentTypeNotApplicable: 'DOCUMENT_TYPE_NOT_APPLICABLE',
  /** 422: the state of a staff or company document does not allow this. */
  documentStateInvalid: 'DOCUMENT_STATE_INVALID',
  /** 422: the document is not the current one, or its renewal is already open. */
  documentAlreadySuperseded: 'DOCUMENT_ALREADY_SUPERSEDED',
  /** 422: the person has a current document of this type, and only one is normal. */
  documentAlreadyCurrent: 'DOCUMENT_ALREADY_CURRENT',
  /** 422: the dates do not fit: expiry before issue, or none where the type has one. */
  documentDatesInvalid: 'DOCUMENT_DATES_INVALID',
  /** 422: the type of document needs its number before it is submitted. */
  documentNumberRequired: 'DOCUMENT_NUMBER_REQUIRED',
  /** 422: nothing is added or changed for an offboarded person. */
  personOffboarded: 'PERSON_OFFBOARDED',
  /** 422: a last day of service in the future, before the first day on record or over a year back. */
  personLastDayNotAllowed: 'PERSON_LAST_DAY_NOT_ALLOWED',
  /** 422: a locked field of a document type, or deactivating a type a requirement still uses. */
  documentTypeLocked: 'DOCUMENT_TYPE_LOCKED',
  /** 422: the tenant already has a document type with this code. */
  documentTypeCodeDuplicate: 'DOCUMENT_TYPE_CODE_DUPLICATE',
  /** 422: a requirement that states a law cannot be removed, deactivated or relaxed. */
  requirementLocked: 'REQUIREMENT_LOCKED',
  /** 422: an active requirement already exists for this role, type, emirate and regime. */
  requirementDuplicate: 'REQUIREMENT_DUPLICATE',
  /** 422: the pattern could print the same reference as another series of the project. */
  numberingPatternCollision: 'NUMBERING_PATTERN_COLLISION',
  /** 422: a number of this series has been issued, so its pattern can no longer change. */
  numberingSchemeFrozen: 'NUMBERING_SCHEME_FROZEN',
  numberingNumberTaken: 'NUMBERING_NUMBER_TAKEN',
  /** 422: the pattern or its scope needs a code (originator, discipline, type, zone) not supplied. */
  numberingValueMissing: 'NUMBERING_VALUE_MISSING',
  /** 422: the same person may not take both parts of a maker-checker pair (device enrol and approve). */
  segregationOfDuties: 'SEGREGATION_OF_DUTIES',
  /**
   * 422: a record-only party (spec 01 R-62, L-061: a subcontractor, supplier, authority or any party set
   * record-only) has no users, so nobody can be seated for it and no record can be shared with it.
   */
  recordOnlyParticipant: 'RECORD_ONLY_PARTICIPANT',
  /** 409: the last administrator of a company who can sign in stays. */
  lastAdministrator: 'LAST_ADMINISTRATOR',
  /** 409: this installation has no way to reset a second factor at its identity provider. */
  secondFactorResetUnavailable: 'SECOND_FACTOR_RESET_UNAVAILABLE',
  /** 409: the person alone can act on an open review step. */
  openStepHeldAlone: 'OPEN_STEP_HELD_ALONE',
  /** 403: nobody gives or takes their own role. */
  ownRole: 'OWN_ROLE',
  /** 409: the company's administrator has not signed in yet. */
  notAccepted: 'NOT_ACCEPTED',
  hostCompanyStays: 'HOST_COMPANY_STAYS',
  companySuspended: 'COMPANY_SUSPENDED',
  lastClientCompany: 'LAST_CLIENT_COMPANY',
  /** 403: a company that has an administrator invites and corrects its own (RULINGS 32). */
  companyDecidesItself: 'COMPANY_DECIDES_ITSELF',
  /** 403: a person with seats on projects keeps their address until the seats are ended. */
  seatsHeld: 'SEATS_HELD',
  /** 409: another project of the installation has this code. */
  projectCodeTaken: 'PROJECT_CODE_TAKEN',
  /** A company cannot leave a project while it alone is responsible for some of its records. */
  recordsToHandOver: 'RECORDS_TO_HAND_OVER',
  /** 422: the outcome may not be recorded without a comment that says why. */
  decisionCommentRequired: 'DECISION_COMMENT_REQUIRED',
  /** 422: a `clientId` was repeated with a different body (docs/api/conventions.md §4.5). */
  clientIdReused: 'CLIENT_ID_REUSED',
  /** 422: the record's state does not allow this transition (for example approving an active device). */
  deviceStateInvalid: 'DEVICE_STATE_INVALID',
  /** 422: the record's state does not allow this change (for example editing a submitted record). */
  recordStateInvalid: 'RECORD_STATE_INVALID',
  /** 403: the device was revoked and may only use the quarantine route. */
  deviceRevoked: 'DEVICE_REVOKED',
  /** A record-only blocking party has no main contractor to act for it (blocker register). */
  blockerProxyRequired: 'BLOCKER_PROXY_REQUIRED',
  /** 422: a raise names no holder and the responsibility matrix suggests none. */
  blockerHolderUnresolved: 'BLOCKER_HOLDER_UNRESOLVED',
  /** 422: the matrix names several companies equally; the raiser must choose. */
  blockerHolderAmbiguous: 'BLOCKER_HOLDER_AMBIGUOUS',
  blockerNotOpen: 'BLOCKER_NOT_OPEN',
  /** The new company already has an open blocker for the same source. */
  blockerSourceAlreadyAssigned: 'BLOCKER_SOURCE_ALREADY_ASSIGNED',
  /** 422: an active matrix row already covers this kind, scope and zone. */
  responsibilityScopeTaken: 'RESPONSIBILITY_SCOPE_TAKEN',
  /** 422: a retired matrix row cannot be changed or retired again. */
  responsibilityRowRetired: 'RESPONSIBILITY_ROW_RETIRED',
  /** 422: the seat already has a primary holder (organisation chart). */
  positionHolderConflict: 'POSITION_HOLDER_CONFLICT',
  /** 422: a seat somebody holds cannot be removed (organisation chart). */
  positionHeld: 'POSITION_HELD',
  /** 401: no or invalid credentials. */
  unauthorized: 'UNAUTHORIZED',
  /**
   * 403 raised by the framework or a transport-level guard. The policy
   * service's per-object denial gets its own `POLICY_DENIED` code when it
   * lands (spec 01); this one deliberately carries no policy meaning.
   */
  forbidden: 'FORBIDDEN',
  /** 409: a request names its writer in `X-PM-Acting-As`, and the session is somebody else's. */
  actingAsChanged: 'ACTING_AS_CHANGED',
  /** 403: a setting of the whole project is the client's or the host company's to change here. */
  siteSettingsReserved: 'SITE_SETTINGS_RESERVED',
  /** 403: the caller's appointment on the contract no longer lets it act on the step. The timer stores the same code. */
  noAccess: 'NO_ACCESS',
  notFound: 'NOT_FOUND',
  /** 404 (503 for signed device ingest): this installation has the module switched off. */
  moduleDisabled: 'MODULE_DISABLED',
  /** 422: `complete` was called before the client's upload reached storage. */
  uploadIncomplete: 'UPLOAD_INCOMPLETE',
  /** 422: the uploaded object's size or type differs from its declaration; the attachment is rejected. */
  uploadContentMismatch: 'UPLOAD_CONTENT_MISMATCH',
  /** 422: the uploaded file is locked with a password, so it cannot be scanned and was refused. */
  attachmentEncrypted: 'ATTACHMENT_ENCRYPTED',
  /** 422: a video or voice note is longer than is accepted; it was refused. */
  attachmentMediaTooLong: 'ATTACHMENT_MEDIA_TOO_LONG',
  /** 422: a video or voice note whose structure cannot be checked; it was refused. */
  attachmentMediaUnreadable: 'ATTACHMENT_MEDIA_UNREADABLE',
  /** A file of a kind a record does not take; the web's message names the kinds that are. */
  attachmentTypeNotAccepted: 'ATTACHMENT_TYPE_NOT_ACCEPTED',
  /** 422: a concurrent request changed the attachment first; re-read it and retry. */
  attachmentStateChanged: 'ATTACHMENT_STATE_CHANGED',
  attachmentRecordClosed: 'ATTACHMENT_RECORD_CLOSED',
  /** 422: an answer waits for its files to finish uploading and being checked. */
  rfiFilesBeingChecked: 'RFI_FILES_BEING_CHECKED',
  /** 422: a file of the answer did not pass its check and has to be removed first. */
  rfiFileRefused: 'RFI_FILE_REFUSED',
  /** 422: the company asked is no longer on the project; send the request to another. */
  rfiAddresseeGone: 'RFI_ADDRESSEE_GONE',
  /** 422: the grantee already holds another role on the record; revoke it before granting a different one (`record_party_grant`). */
  grantRoleConflict: 'GRANT_ROLE_CONFLICT',
  /** 422: a record always keeps at least one originator, so the last one cannot be revoked (`record_party_grant`). */
  lastOriginator: 'LAST_ORIGINATOR',
  /** 422: a free-text field of a WSH, GRT or TND record carries an amount or a price (conventions section 7.8). `params.field` names the field. */
  moneyInText: 'MONEY_IN_TEXT',
  /** The meeting is not in a state that allows the step. */
  meetingStateInvalid: 'MEETING_STATE_INVALID',
  /** A meeting closes only when every invitee has an attendance value. */
  attendanceIncomplete: 'ATTENDANCE_INCOMPLETE',
  /** 403: only a consultant may start a conversation with the client side (L-055 j). */
  chatPartyNotReachable: 'CHAT_PARTY_NOT_REACHABLE',
  /** 409: a channel keeps an administrator; name another before this one goes. */
  chatLastAdministrator: 'CHAT_LAST_ADMINISTRATOR',
  /** 422: nothing more can be written here, whatever the cause. */
  conversationReadOnly: 'CONVERSATION_READ_ONLY',
  /** 409: the time in which a message can be changed or removed has passed. */
  chatEditWindowClosed: 'CHAT_EDIT_WINDOW_CLOSED',
  /** 422: the company or person of an action cannot be asked to do it. */
  actionOwnerInvalid: 'ACTION_OWNER_INVALID',
  /** 422: the draft minutes are not complete enough to be issued. */
  minutesInvalid: 'MINUTES_INVALID',
  /** 429: too many requests; `Retry-After` is set. */
  rateLimited: 'RATE_LIMITED',
  /** 422: the form definition fails the publish checks; `errors[]` names each problem (design forms-builder §2.6). */
  formDefinitionInvalid: 'FORM_DEFINITION_INVALID',
  /** 422: another form definition of this tenant already has the key. */
  formKeyTaken: 'FORM_KEY_TAKEN',
  /** 422: only a published form version can be retired. */
  formVersionNotPublished: 'FORM_VERSION_NOT_PUBLISHED',
  /** 422: the form version is revoked, which is final. */
  formVersionRevoked: 'FORM_VERSION_REVOKED',
  /** 422: a submitted form does not change; a correction makes a new revision of it. */
  formSubmissionLocked: 'FORM_SUBMISSION_LOCKED',
  /** 422: the form version was retired more than the allowed days ago; start the newest one. */
  formVersionRetired: 'FORM_VERSION_RETIRED',
  /** 409: the request clashes with the current state of the resource (duplicate, illegal transition). */
  conflict: 'CONFLICT',
  /** 422: the drawing already has a revision that is not yet published or withdrawn. */
  revisionInUse: 'REVISION_IN_USE',
  /** 422: the revision has no file yet. */
  revisionFileRequired: 'REVISION_FILE_REQUIRED',
  /** 422: the newest file of the revision has not passed the scan. */
  revisionFileNotReady: 'REVISION_FILE_NOT_READY',
  /** 409: the copy that printing works on is still being made. Ask again shortly. */
  drawingPrintNotReady: 'DRAWING_PRINT_NOT_READY',
  /** 422: this file cannot be printed with a control mark; the detail says why. */
  drawingPrintUnavailable: 'DRAWING_PRINT_UNAVAILABLE',
  /** 503: too many print copies are being made at once. */
  drawingPrintBusy: 'DRAWING_PRINT_BUSY',
  /** 422: a converted drawing is shared only after its company compared the PDF with it. */
  drawingConversionNotConfirmed: 'DRAWING_CONVERSION_NOT_CONFIRMED',
  /** 422: the canonical copy of a file was asked for too often; it has to be uploaded again. */
  canonicalCopyRestartLimit: 'CANONICAL_COPY_RESTART_LIMIT',
  /** 422: the revision's container does not allow this action. */
  revisionStateInvalid: 'REVISION_STATE_INVALID',
  /** 409: optimistic concurrency, the caller's `If-Match` row version is no longer current (spec 01 R-5, conventions section 5). */
  staleVersion: 'STALE_VERSION',
  /** 409: the unfinished markup a decision would seal is not what the decider was shown. */
  reviewDraftsChanged: 'REVIEW_DRAFTS_CHANGED',
  /** 409: another request holds the same idempotency key and did not finish within the lock timeout (conventions section 4.4). */
  idempotencyInProgress: 'IDEMPOTENCY_IN_PROGRESS',
  /** 422: an idempotency key was reused with a different request (conventions section 4.4). */
  idempotencyKeyReused: 'IDEMPOTENCY_KEY_REUSED',
  /** 428: a write to a versioned record carried no `If-Match` header (conventions section 5.2). */
  preconditionRequired: 'PRECONDITION_REQUIRED',
  /** 409: a workflow decision targets a step that is not open (ADR-0014 D8). */
  stepNotOpen: 'STEP_NOT_OPEN',
  /** 422: the chosen outcome is not allowed on this workflow step. */
  outcomeNotAllowed: 'OUTCOME_NOT_ALLOWED',
  /** 422: the step requires a signature event and none was supplied. */
  signatureRequired: 'SIGNATURE_REQUIRED',
  /** 422: a field of the record being signed is hidden from the signer. */
  signatureSubjectNotVisible: 'SIGNATURE_SUBJECT_NOT_VISIBLE',
  /** The stored evidence is damaged: no bundle can be made from it. A check answers `invalid`. */
  signatureEvidenceDamaged: 'SIGNATURE_EVIDENCE_DAMAGED',
  /** 422: the signing challenge is older than five minutes. */
  signatureChallengeExpired: 'SIGNATURE_CHALLENGE_EXPIRED',
  /** 422: the signing challenge was already used. */
  signatureChallengeUsed: 'SIGNATURE_CHALLENGE_USED',
  /** 503: the key store cannot seal, so nothing was recorded. */
  signatureKeyUnavailable: 'SIGNATURE_KEY_UNAVAILABLE',
  /** 422: a decision exists, so the record can no longer be recalled. */
  recallNotAllowed: 'RECALL_NOT_ALLOWED',
  /** 422: the decision would leave another step of the group with nobody who may take it. */
  decisionWouldStrandStep: 'DECISION_WOULD_STRAND_STEP',
  /** 422: the assistant is switched off here, or its processing statement is not accepted. */
  assistantNotEnabled: 'ASSISTANT_NOT_ENABLED',
  /** 422: this month's AI budget of the installation is used up. */
  assistantBudgetExhausted: 'ASSISTANT_BUDGET_EXHAUSTED',
  /** 422: the person's previous question is still being answered. */
  assistantTurnInProgress: 'ASSISTANT_TURN_IN_PROGRESS',
  /** 422: AI is switched on without accepting the current processing statement. */
  aiStatementNotAccepted: 'AI_STATEMENT_NOT_ACCEPTED',
  /** 422: a government client's installation cannot switch AI on. */
  aiGovernmentApprovalRequired: 'AI_GOVERNMENT_APPROVAL_REQUIRED',
  /** 422: AI is switched on without a positive monthly budget. */
  aiBudgetRequired: 'AI_BUDGET_REQUIRED',
  /** 422: S3 and S4 data never reaches a model. */
  aiClassNotAllowed: 'AI_CLASS_NOT_ALLOWED',
  /** 422: a step cannot be reassigned, because nobody who holds its role may take it. */
  noEligibleAssignee: 'NO_ELIGIBLE_ASSIGNEE',
  /** 422: a step cannot be reassigned, because its role resolves to the same people. */
  assigneesUnchanged: 'ASSIGNEES_UNCHANGED',
  /** 422: a workflow template failed publish validation. */
  templateInvalid: 'TEMPLATE_INVALID',
  /** 422: no step of the template applies to this record's facts. */
  noApplicableStep: 'NO_APPLICABLE_STEP',
  /** 422: the instance is not waiting for a resubmission. */
  instanceNotAwaitingResubmission: 'INSTANCE_NOT_AWAITING_RESUBMISSION',
  /** 422: the record already has an open workflow instance. */
  instanceAlreadyOpen: 'INSTANCE_ALREADY_OPEN',
  /** 422: a workflow condition names a fact the module did not supply. */
  factMissing: 'FACT_MISSING',
  /** 422: the workflow instance is closed, which is terminal (ADR-0014 D3). */
  instanceClosed: 'INSTANCE_CLOSED',
  /** 422: a new workflow instance can follow only a closed instance of the same record (ADR-0014 ER-9). */
  previousInstanceNotClosed: 'PREVIOUS_INSTANCE_NOT_CLOSED',
  /** 422: the record has a closed workflow instance and the start did not name it. */
  previousInstanceRequired: 'PREVIOUS_INSTANCE_REQUIRED',
  /** 422: the named instance already has a successor; only the latest can be followed. */
  previousInstanceAlreadyFollowed: 'PREVIOUS_INSTANCE_ALREADY_FOLLOWED',
  previousInstanceContractMismatch: 'PREVIOUS_INSTANCE_CONTRACT_MISMATCH',
  /** 422: progress is claimed on a leaf; this WBS node has children. */
  progressNodeNotLeaf: 'PROGRESS_NODE_NOT_LEAF',
  /** 422: a WBS node with progress entries cannot become a parent. */
  progressNodeHasEntries: 'PROGRESS_NODE_HAS_ENTRIES',
  /** 422: the leaf has no progress method yet (set by the baseline import). */
  progressNodeNotConfigured: 'PROGRESS_NODE_NOT_CONFIGURED',
  /** 422: a step of a sequential leaf was ticked before an earlier one. */
  progressStepOrderInvalid: 'PROGRESS_STEP_ORDER_INVALID',
  /** 422: a claim below the last certified value needs a correction reason. */
  progressClaimBelowCertified: 'PROGRESS_CLAIM_BELOW_CERTIFIED',
  /** 422: a later correction replaced this claim, so it can no longer be certified. */
  progressClaimSuperseded: 'PROGRESS_CLAIM_SUPERSEDED',
  /** 422: an adjusted or rejected verification needs a comment. */
  progressVerificationCommentRequired: 'PROGRESS_VERIFICATION_COMMENT_REQUIRED',
  /** 422: a hold point is not released. `params` names it and the releasing party. */
  progressHoldPointBlocked: 'PROGRESS_HOLD_POINT_BLOCKED',
  /** 422: a parent lacks weights for some of its children. */
  progressWeightIncomplete: 'PROGRESS_WEIGHT_INCOMPLETE',
  /** 422: a weight is outside 1 to 10,000. */
  progressWeightNotPositive: 'PROGRESS_WEIGHT_NOT_POSITIVE',
  /** 422: the weights of a sibling group do not sum to 10,000. */
  progressWeightSumInvalid: 'PROGRESS_WEIGHT_SUM_INVALID',
  /** 422: the weight set is active or superseded and no longer changes. */
  progressWeightSetNotDraft: 'PROGRESS_WEIGHT_SET_NOT_DRAFT',
  /** 422: the project has no work breakdown to weigh or to plan. */
  progressWbsEmpty: 'PROGRESS_WBS_EMPTY',
  /** 422: the programme and its weights are the main contractor's, and the project has none. */
  progressNoMainContractor: 'PROGRESS_NO_MAIN_CONTRACTOR',
  /** 422: the project has a programme already. */
  programmeExists: 'PROGRAMME_EXISTS',
  /** 422: the links form a circle; `params.activities` names them. */
  programmeCycle: 'PROGRAMME_CYCLE',
  /** 422: a link to itself, twice, or to no activity. */
  programmeLinkInvalid: 'PROGRAMME_LINK_INVALID',
  /** 422: a duration that does not fit the kind, or a code or id used twice. */
  programmeActivityInvalid: 'PROGRAMME_ACTIVITY_INVALID',
  /** 422: actual dates or remaining days that contradict each other or the data date. */
  programmeActualInvalid: 'PROGRAMME_ACTUAL_INVALID',
  /** 422: a week without a working day. */
  programmeCalendarInvalid: 'PROGRAMME_CALENDAR_INVALID',
  /** 422: a calendar still used by an activity. */
  programmeCalendarInUse: 'PROGRAMME_CALENDAR_IN_USE',
  /** 422: a date falls outside 2000 to 2099. */
  programmeOutOfRange: 'PROGRAMME_OUT_OF_RANGE',
  /** 422: more activities or links than a programme may hold. */
  programmeTooLarge: 'PROGRAMME_TOO_LARGE',
  programmeOwnerStands: 'PROGRAMME_OWNER_STANDS',
  progressReportExists: 'PROGRESS_REPORT_EXISTS',
  progressReportNotReady: 'PROGRESS_REPORT_NOT_READY',
  /** 422: the programme file has faults; the import report lists them. */
  baselineImportInvalid: 'BASELINE_IMPORT_INVALID',
  /** 422: the attached file is missing, not yet scanned, refused, too large or was replaced. */
  baselineImportFileUnusable: 'BASELINE_IMPORT_FILE_UNUSABLE',
  /** 422: the import is already committed. */
  baselineImportCommitted: 'BASELINE_IMPORT_COMMITTED',
  /** 422: a weekly curve goes into a draft baseline, and the project has none. */
  baselineNoDraft: 'BASELINE_NO_DRAFT',
  /** 422: a locked baseline is never edited. */
  baselineLocked: 'BASELINE_LOCKED',
  /** 422: the step needs a baseline that was submitted and is waiting. */
  baselineNotSubmitted: 'BASELINE_NOT_SUBMITTED',
  /** 422: the baseline is already submitted or has its no-objection. */
  baselineAlreadySubmitted: 'BASELINE_ALREADY_SUBMITTED',
  /** 422: this project locks a baseline only after the consultant's no-objection. */
  baselineNotApproved: 'BASELINE_NOT_APPROVED',
  /** 422: the programme or the weights in force changed since it was submitted. */
  baselineChanged: 'BASELINE_CHANGED',
  /** 422: no weight set is in force, so the plan cannot be weighed. */
  baselineNoActiveWeights: 'BASELINE_NO_ACTIVE_WEIGHTS',
  /** 422: a revised baseline is locked with a reason. */
  baselineReasonRequired: 'BASELINE_REASON_REQUIRED',
  /** 422: receipt is recorded of a locked baseline only. */
  baselineNotLocked: 'BASELINE_NOT_LOCKED',
  /** 422: the project has a milestone with this code, or already has its handover milestone. */
  milestoneDuplicate: 'MILESTONE_DUPLICATE',
  /** 422: the company has already recorded its receipt. */
  baselineAlreadyAcknowledged: 'BASELINE_ALREADY_ACKNOWLEDGED',
  /** 422: the file is not a PNG within the limits of a stamp image, or the scanner found it harmful. */
  stampImageInvalid: 'STAMP_IMAGE_INVALID',
  /** 409: the company already has a stamp of this purpose that is not revoked. */
  stampPurposeTaken: 'STAMP_PURPOSE_TAKEN',
  /** 422: the stamp, version or signatory is not in a state that allows this. */
  stampStateInvalid: 'STAMP_STATE_INVALID',
  /** 422: a stamp is put into use only when somebody may apply it. */
  stampNeedsSignatory: 'STAMP_NEEDS_SIGNATORY',
  /** 422: something is drawn where the stamp would stand, another stamp is there, or it leaves the sheet. */
  stampPlaceTaken: 'STAMP_PLACE_TAKEN',
  /** 409: this stamp already stands on this page of this revision. */
  stampAlreadyPlaced: 'STAMP_ALREADY_PLACED',
  methodNotAllowed: 'METHOD_NOT_ALLOWED',
  payloadTooLarge: 'PAYLOAD_TOO_LARGE',
  uriTooLong: 'URI_TOO_LONG',
  unsupportedMediaType: 'UNSUPPORTED_MEDIA_TYPE',
  internalError: 'INTERNAL_ERROR',
  serviceUnavailable: 'SERVICE_UNAVAILABLE',
  /** 401: the web session passed its idle or absolute limit (ADR-0011 D5). */
  sessionExpired: 'SESSION_EXPIRED',
  /** 401: the session was ended by something other than its own logout, e.g. the device-list cap (ADR-0011 D12). */
  sessionRevoked: 'SESSION_REVOKED',
  /** 401: the action needs a more recent or stronger authentication than the session has (ADR-0011 D5). */
  stepUpRequired: 'STEP_UP_REQUIRED',
  /** 409: the person belongs to several companies and has not chosen which to act for. */
  companyNotChosen: 'COMPANY_NOT_CHOSEN',
  /** 403: a cookie-authenticated, state-changing request failed the CSRF checks (ADR-0011 D4). */
  csrfRejected: 'CSRF_REJECTED',
  /** 503: the session store is unreachable or refused a write. Never treated as anonymous (ADR-0011 D2). */
  sessionStoreUnavailable: 'SESSION_STORE_UNAVAILABLE',
  /** 503: the session could not be revalidated and its access token has expired (ADR-0011 D5). */
  identityProviderUnavailable: 'IDENTITY_PROVIDER_UNAVAILABLE',
  /** 503: the session key provider is unreachable and the data key is not cached (ADR-0011 D2). */
  sessionKeyUnavailable: 'SESSION_KEY_UNAVAILABLE',
  /** 503: too many login transactions are pending (ADR-0011 D11). */
  loginBusy: 'LOGIN_BUSY',
} as const;

export type ProblemCode = (typeof PROBLEM_CODES)[keyof typeof PROBLEM_CODES];

/** Problem `type` URI for a code, e.g. `VALIDATION_FAILED` -> `urn:problem:validation-failed`. */
export function problemTypeUri(code: string): string {
  return `urn:problem:${code.toLowerCase().replaceAll('_', '-')}`;
}

export const problemFieldErrorSchema = z.object({
  /** Dot-separated path to the offending field; empty for the whole input. */
  path: z.string(),
  message: z.string(),
});
export type ProblemFieldError = z.infer<typeof problemFieldErrorSchema>;

/**
 * RFC 9457 Problem Details, served as `application/problem+json`, with the
 * repo's extension members `code`, `requestId` and (for validation) `errors`.
 */
/**
 * Machine-readable, rule-specific values (conventions section 3): camelCase keys, scalar values,
 * never free text, hidden ids or personal data, never localised.
 */
export const problemParamsSchema = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean()]),
);
export type ProblemParams = z.infer<typeof problemParamsSchema>;

export const problemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int().min(400).max(599),
  detail: z.string().optional(),
  instance: z.string().optional(),
  code: z.string(),
  requestId: z.string(),
  errors: z.array(problemFieldErrorSchema).optional(),
  params: problemParamsSchema.optional(),
});
export type ProblemDetails = z.infer<typeof problemDetailsSchema>;

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';
