import { HttpException } from '@nestjs/common';
import {
  CONTRACT_PROBLEM_CODES,
  DOCUMENT_CONTROL_PROBLEM_CODES,
  AUTHORITY_PROBLEM_CODES,
  QUALITY_PROBLEM_CODES,
  HSE_PROBLEM_CODES,
  PROBLEM_CODES,
  type ProblemCode,
  type ProblemDetails,
  problemTypeUri,
  HANDOVER_PROBLEM_CODES,
  PAYMENT_CLAIM_PROBLEM_CODES,
  VARIATION_PROBLEM_CODES,
} from '@pm/contracts';
import { isStatementTimeout } from '../database/transaction-runner.js';
import { DomainError, type DomainProblemCode } from '../errors/domain-error.js';

export interface ProblemContext {
  readonly requestId: string;
  /** Request path without the query string. */
  readonly instance: string;
}

export interface MappedProblem {
  readonly problem: ProblemDetails;
  /** `error` = needs action (5xx); `warn` = the caller's fault (4xx). */
  readonly logLevel: 'error' | 'warn';
}

const TITLES: Readonly<Record<DomainProblemCode, string>> = {
  [VARIATION_PROBLEM_CODES.variationContractKindNotSupported]: 'Contract Not Valid For A Variation',
  [VARIATION_PROBLEM_CODES.variationNotEditable]: 'Variation No Longer Editable',
  [VARIATION_PROBLEM_CODES.variationAlreadyDecided]: 'Step No Longer Possible',
  [VARIATION_PROBLEM_CODES.proposalIncomplete]: 'Proposal Incomplete',
  [VARIATION_PROBLEM_CODES.variationReviewerMissing]: 'Variation Reviewer Missing',
  [VARIATION_PROBLEM_CODES.deviationAlreadyDecided]: 'Step No Longer Possible',
  [VARIATION_PROBLEM_CODES.deviationLocationRequired]: 'Location Required',
  [VARIATION_PROBLEM_CODES.deviationBaselineRequired]: 'Baseline Required',
  [VARIATION_PROBLEM_CODES.deviationReviewerMissing]: 'Deviation Reviewer Missing',
  [VARIATION_PROBLEM_CODES.approvalDelegationUnavailable]: 'Approval Delegation Unavailable',
  [HANDOVER_PROBLEM_CODES.closeoutItemNotEditable]: 'Item Cannot Be Changed',
  [HANDOVER_PROBLEM_CODES.closeoutFilesRequired]: 'Files Needed',
  [HANDOVER_PROBLEM_CODES.closeoutPriceFreeDeclarationRequired]: 'Price Statement Needed',
  [HANDOVER_PROBLEM_CODES.closeoutAsBuiltRequired]: 'As-Built Drawing Needed',
  [HANDOVER_PROBLEM_CODES.closeoutNoContractor]: 'No Main Contractor',
  [HANDOVER_PROBLEM_CODES.closeoutNoReviewer]: 'No Consultant To Review',
  [HANDOVER_PROBLEM_CODES.handoverAttestationExists]: 'Already Attested',
  [PAYMENT_CLAIM_PROBLEM_CODES.paymentClaimStepNotAllowed]: 'Step Not Allowed',
  [PAYMENT_CLAIM_PROBLEM_CODES.paymentClaimDetailMissing]: 'Detail Missing',
  [PAYMENT_CLAIM_PROBLEM_CODES.paymentClaimNoEngineer]: 'No Engineer On The Contract',
  [PAYMENT_CLAIM_PROBLEM_CODES.paymentClaimContractInvalid]: 'Contract Not Valid For A Claim',
  [PAYMENT_CLAIM_PROBLEM_CODES.paymentClaimNumberTaken]: 'Claim Number Taken',
  [CONTRACT_PROBLEM_CODES.contractRoleInvalid]: 'Contract Role Invalid',
  [CONTRACT_PROBLEM_CODES.contractRoleFixed]: 'Contract Role Fixed',
  [CONTRACT_PROBLEM_CODES.contractRoleConflict]: 'Contract Role Conflict',
  [CONTRACT_PROBLEM_CODES.contractEmployerInvalid]: 'Contract Employer Invalid',
  [CONTRACT_PROBLEM_CODES.contractPartyClassBarred]: 'Contract Party Not Allowed',
  [CONTRACT_PROBLEM_CODES.contractPartyClassMismatch]: 'Contract Party Type Mismatch',
  [CONTRACT_PROBLEM_CODES.contractPartyRecordOnly]: 'Company Has No Login',
  [CONTRACT_PROBLEM_CODES.contractParentRequired]: 'Parent Contract Required',
  [CONTRACT_PROBLEM_CODES.contractParentInvalid]: 'Parent Contract Invalid',
  [CONTRACT_PROBLEM_CODES.contractSubSubcontractUnsupported]: 'Sub-subcontract Not Supported',
  [CONTRACT_PROBLEM_CODES.contractPartiesRequired]: 'Contract Parties Required',
  [CONTRACT_PROBLEM_CODES.contractColumnImmutable]: 'Contract Field Fixed',
  [CONTRACT_PROBLEM_CODES.contractAedAmountMismatch]: 'Dirham Amounts Differ',
  [CONTRACT_PROBLEM_CODES.contractReferenceTaken]: 'Contract Reference Taken',
  [CONTRACT_PROBLEM_CODES.contractPartyTaken]: 'Role Already Held',
  [CONTRACT_PROBLEM_CODES.contractDateNotMain]: 'Date Needs A Main Contract',
  [CONTRACT_PROBLEM_CODES.contractDateNotSet]: 'Completion Date Not Set',
  [CONTRACT_PROBLEM_CODES.contractDateAlreadySet]: 'Completion Date Already Set',
  [CONTRACT_PROBLEM_CODES.contractDateCorrectionInvalid]: 'Correction Entry Invalid',
  [CONTRACT_PROBLEM_CODES.contractDateClaimApplied]: 'Claim Already Applied',
  [CONTRACT_PROBLEM_CODES.contractDateOutOfRange]: 'Completion Date Out Of Range',
  [CONTRACT_PROBLEM_CODES.contractTerminated]: 'Contract Is Over',
  [CONTRACT_PROBLEM_CODES.contractValueNotShown]: 'Contract Value Not Shown',
  [CONTRACT_PROBLEM_CODES.appointmentHasForeignContractRoles]: 'Appointment Holds Contract Roles',

  [DOCUMENT_CONTROL_PROBLEM_CODES.answerNotReturned]: 'Answer Not Returned',
  [DOCUMENT_CONTROL_PROBLEM_CODES.answerSuperseded]: 'Answer Superseded',
  [DOCUMENT_CONTROL_PROBLEM_CODES.notSubcontractorWork]: "Not That Subcontractor's Work",
  [DOCUMENT_CONTROL_PROBLEM_CODES.contactUnconfirmed]: 'Contact Not Confirmed',
  [DOCUMENT_CONTROL_PROBLEM_CODES.contactAddressInUse]: 'Address Already Held',
  [DOCUMENT_CONTROL_PROBLEM_CODES.contactAddressMismatch]: 'Address Does Not Match',
  [DOCUMENT_CONTROL_PROBLEM_CODES.contactSecondPerson]: 'Second Person Needed',
  [DOCUMENT_CONTROL_PROBLEM_CODES.fileNotSendable]: 'File Cannot Be Sent',
  [DOCUMENT_CONTROL_PROBLEM_CODES.attachmentsTooLarge]: 'Files Too Large',
  [DOCUMENT_CONTROL_PROBLEM_CODES.specSectionUnknown]: 'Section Not In The Index',
  [DOCUMENT_CONTROL_PROBLEM_CODES.specSectionDuplicate]: 'Section Already Listed',
  [DOCUMENT_CONTROL_PROBLEM_CODES.sendingNotSetUp]: 'Sending Not Set Up',
  [PROBLEM_CODES.badRequest]: 'Bad Request',
  [PROBLEM_CODES.validationFailed]: 'Validation Failed',
  [PROBLEM_CODES.idempotencyKeyRequired]: 'Idempotency Key Required',
  [PROBLEM_CODES.idempotencyKeyInvalid]: 'Idempotency Key Invalid',
  [PROBLEM_CODES.stageGateClosed]: 'Stage Gate Closed',
  [PROBLEM_CODES.stageTransitionBlocked]: 'Stage Change Not Allowed',
  [PROBLEM_CODES.tenderNotDraft]: 'Tender Is Not a Draft',
  [PROBLEM_CODES.tenderPackageEmpty]: 'Tender Package Incomplete',
  [PROBLEM_CODES.itemNotIssuedForTender]: 'Item Not Issued for Tender',
  [PROBLEM_CODES.referenceInvalid]: 'Reference Invalid',
  [PROBLEM_CODES.chatPartyNotReachable]: 'Cannot Start This Conversation',
  [PROBLEM_CODES.conversationReadOnly]: 'Conversation Is Read Only',
  [PROBLEM_CODES.chatEditWindowClosed]: 'Too Late To Change',
  [PROBLEM_CODES.projectCodeMissing]: 'Project Code Missing',
  [PROBLEM_CODES.segregationOfDuties]: 'Segregation Of Duties',
  [PROBLEM_CODES.recordOnlyParticipant]: 'Record Only Participant',
  [PROBLEM_CODES.lastAdministrator]: 'Last administrator',
  [PROBLEM_CODES.openStepHeldAlone]: 'Open review step',
  [PROBLEM_CODES.secondFactorResetUnavailable]: 'Second factor cannot be reset',
  [PROBLEM_CODES.ownRole]: 'Own role',
  [PROBLEM_CODES.notAccepted]: 'Invitation not accepted',
  [PROBLEM_CODES.companyDecidesItself]: "The company's own to do",
  [PROBLEM_CODES.seatsHeld]: 'Seats held',
  [PROBLEM_CODES.projectCodeTaken]: 'Project code taken',
  [PROBLEM_CODES.recordsToHandOver]: 'Company Alone Responsible for Records',
  [PROBLEM_CODES.decisionCommentRequired]: 'Decision Comment Required',
  [PROBLEM_CODES.clientIdReused]: 'Client Id Reused',
  [PROBLEM_CODES.deviceStateInvalid]: 'Device State Invalid',
  [PROBLEM_CODES.recordStateInvalid]: 'Record State Invalid',
  [PROBLEM_CODES.deviceRevoked]: 'Device Revoked',
  [PROBLEM_CODES.blockerProxyRequired]: 'Blocker Proxy Required',
  [PROBLEM_CODES.blockerHolderUnresolved]: 'Blocker Holder Unresolved',
  [PROBLEM_CODES.blockerHolderAmbiguous]: 'Blocker Holder Ambiguous',
  [PROBLEM_CODES.blockerNotOpen]: 'Blocker Not Open',
  [PROBLEM_CODES.blockerSourceAlreadyAssigned]: 'Blocker Source Already Assigned',
  [PROBLEM_CODES.responsibilityScopeTaken]: 'Responsibility Scope Taken',
  [PROBLEM_CODES.responsibilityRowRetired]: 'Responsibility Row Retired',
  [PROBLEM_CODES.positionHolderConflict]: 'Position Holder Conflict',
  [PROBLEM_CODES.positionHeld]: 'Position Held',
  [PROBLEM_CODES.rateLimited]: 'Too Many Requests',
  [PROBLEM_CODES.unauthorized]: 'Unauthorized',
  [PROBLEM_CODES.forbidden]: 'Forbidden',
  [PROBLEM_CODES.noAccess]: 'No Access',
  [PROBLEM_CODES.notFound]: 'Not Found',
  [PROBLEM_CODES.moduleDisabled]: 'Module Disabled',
  [PROBLEM_CODES.moneyInText]: 'Money In Text',
  [PROBLEM_CODES.meetingStateInvalid]: 'Meeting State Invalid',
  [PROBLEM_CODES.attendanceIncomplete]: 'Attendance Incomplete',
  [PROBLEM_CODES.actionOwnerInvalid]: 'Action Owner Invalid',
  [PROBLEM_CODES.minutesInvalid]: 'Minutes Invalid',
  [PROBLEM_CODES.formDefinitionInvalid]: 'Form Definition Invalid',
  [PROBLEM_CODES.formKeyTaken]: 'Form Key Taken',
  [PROBLEM_CODES.formVersionNotPublished]: 'Form Version Not Published',
  [PROBLEM_CODES.formVersionRevoked]: 'Form Version Revoked',
  [PROBLEM_CODES.formVersionRetired]: 'Form Version Retired',
  [PROBLEM_CODES.formSubmissionLocked]: 'Form Submission Locked',
  [PROBLEM_CODES.uploadIncomplete]: 'Upload incomplete',
  [PROBLEM_CODES.uploadContentMismatch]: 'Upload content mismatch',
  [PROBLEM_CODES.attachmentEncrypted]: 'Password-protected file',
  [PROBLEM_CODES.assistantNotEnabled]: 'Assistant not switched on',
  [PROBLEM_CODES.assistantBudgetExhausted]: 'Assistant budget used up',
  [PROBLEM_CODES.assistantTurnInProgress]: 'Assistant still answering',
  [PROBLEM_CODES.aiStatementNotAccepted]: 'Statement not accepted',
  [PROBLEM_CODES.aiGovernmentApprovalRequired]: 'AI is off for government clients',
  [PROBLEM_CODES.aiBudgetRequired]: 'A monthly budget is needed',
  [PROBLEM_CODES.aiClassNotAllowed]: 'Data class not allowed',
  [PROBLEM_CODES.attachmentStateChanged]: 'Attachment state changed',
  [PROBLEM_CODES.attachmentRecordClosed]: 'Record takes no more files',
  [PROBLEM_CODES.rfiFilesBeingChecked]: 'Files are still being checked',
  [PROBLEM_CODES.rfiFileRefused]: 'A file was refused',
  [PROBLEM_CODES.rfiAddresseeGone]: 'The company asked has left the project',
  [PROBLEM_CODES.grantRoleConflict]: 'Grant role conflict',
  [PROBLEM_CODES.lastOriginator]: 'Last originator',
  [PROBLEM_CODES.conflict]: 'Conflict',
  [PROBLEM_CODES.revisionInUse]: 'Revision In Use',
  [PROBLEM_CODES.revisionFileRequired]: 'Revision File Required',
  [HSE_PROBLEM_CODES.ptwLeadTimeNotMet]: 'Permit Lead Time Not Met',
  [HSE_PROBLEM_CODES.ptwNotEditable]: 'Permit Not Editable',
  [HSE_PROBLEM_CODES.ptwPlaceHasReadings]: 'Permit Has Readings For Its Place',
  [HSE_PROBLEM_CODES.ptwPrerequisiteUnmet]: 'Permit Prerequisite Unmet',
  [HSE_PROBLEM_CODES.ptwTeamInductionInvalid]: 'Permit Team Not Inducted',
  [HSE_PROBLEM_CODES.ptwConflictAckRequired]: 'Permit Conflict Not Accepted',
  [HSE_PROBLEM_CODES.ptwStopStands]: 'Work Is Stopped Here',
  [HSE_PROBLEM_CODES.ptwNotPendingChecks]: 'Permit Not Waiting For Issue',
  [HSE_PROBLEM_CODES.ptwValidityExceeded]: 'Permit Validity Too Long',
  [HSE_PROBLEM_CODES.ptwNotRenewalDue]: 'Permit Not Due For Renewal',
  [HSE_PROBLEM_CODES.ptwTotalValidityExceeded]: 'Permit Lifetime Exceeded',
  [HSE_PROBLEM_CODES.ptwRenewalNotRequested]: 'Permit Renewal Not Requested',
  [HSE_PROBLEM_CODES.ptwPastValidity]: 'Permit Has Ended',
  [HSE_PROBLEM_CODES.ptwNotIssued]: 'Permit Not Issued',
  [HSE_PROBLEM_CODES.ptwNotActive]: 'Permit Not Active',
  [HSE_PROBLEM_CODES.ptwNotSuspended]: 'Permit Not Suspended',
  [HSE_PROBLEM_CODES.incidentOccurredInFuture]: 'Incident Time In The Future',
  [HSE_PROBLEM_CODES.incidentPrivateAlreadyRecorded]: 'Already Recorded',
  [HSE_PROBLEM_CODES.incidentTakesNoRecord]: 'Incident Takes No New Record',
  [HSE_PROBLEM_CODES.incidentNotClassifiable]: 'Incident Cannot Be Classified This Way',
  [HSE_PROBLEM_CODES.incidentReasonRequired]: 'A Reason Is Required',
  [HSE_PROBLEM_CODES.incidentNoticeNotPending]: 'Notice Is Already Answered',
  [HSE_PROBLEM_CODES.incidentNoticeSentOutOfRange]: 'Time Sent Is Out Of Range',
  [HSE_PROBLEM_CODES.incidentStageNotAllowed]: 'Incident Is At Another Stage',
  [HSE_PROBLEM_CODES.incidentCausesIncomplete]: 'Causes Are Incomplete',
  [HSE_PROBLEM_CODES.incidentCloseBlocked]: 'Incident Cannot Be Closed Yet',
  [HSE_PROBLEM_CODES.manHoursPeriodDuplicate]: 'This Month Already Has Hours',
  [HSE_PROBLEM_CODES.manHoursOwnConfirmation]: 'Another Person Confirms',
  [HSE_PROBLEM_CODES.incidentCostNoContract]: 'No Contract Covers This Company',
  [HSE_PROBLEM_CODES.incidentCostContractRequired]: 'Choose The Contract',
  [HSE_PROBLEM_CODES.incidentCostWithdrawn]: 'Cost Entry Withdrawn',
  [HSE_PROBLEM_CODES.personalIdentifierInText]: 'Identity Number In Text',
  [AUTHORITY_PROBLEM_CODES.mandatoryApprovalMissing]: 'Mandatory Approval Missing',
  [AUTHORITY_PROBLEM_CODES.uploaderNotResponsibleParty]: 'Uploader Not Responsible',
  [AUTHORITY_PROBLEM_CODES.obtainedByNotAllowed]: 'Obtainer Not Allowed',
  [AUTHORITY_PROBLEM_CODES.duplicateAuthorityReference]: 'Duplicate Authority Reference',
  [AUTHORITY_PROBLEM_CODES.requirementDependencyUnmet]: 'Requirement Dependency Unmet',
  [AUTHORITY_PROBLEM_CODES.requirementNotOpen]: 'Requirement Not Open',
  [AUTHORITY_PROBLEM_CODES.authorityProfileMissing]: 'Authority Profile Missing',
  [AUTHORITY_PROBLEM_CODES.authorityReasonRequired]: 'Reason Required',
  [QUALITY_PROBLEM_CODES.inspectionNotEditable]: 'Inspection Not Editable',
  [QUALITY_PROBLEM_CODES.inspectionNotBookable]: 'Inspection Not Bookable',
  [QUALITY_PROBLEM_CODES.wirAlreadyDecided]: 'Inspection Already Decided',
  [QUALITY_PROBLEM_CODES.wirNotRejected]: 'Inspection Not Rejected',
  [QUALITY_PROBLEM_CODES.authorityInspectionNotOpen]: 'Authority Inspection Not Open',
  [QUALITY_PROBLEM_CODES.authorityActionNotOpen]: 'Authority Action Not Open',
  [QUALITY_PROBLEM_CODES.ncrHasNoContract]: 'NCR Has No Contract',
  [QUALITY_PROBLEM_CODES.ncrHasContract]: 'NCR Has A Contract',
  [QUALITY_PROBLEM_CODES.ncrContractAmbiguous]: 'NCR Contract Not Named',
  [QUALITY_PROBLEM_CODES.ncrNotOpen]: 'NCR Not Open',
  [QUALITY_PROBLEM_CODES.ncrNotDraft]: 'NCR Not Draft',
  [QUALITY_PROBLEM_CODES.ncrNotIssued]: 'NCR Not Issued',
  [QUALITY_PROBLEM_CODES.ncrNotAcknowledged]: 'NCR Not Acknowledged',
  [QUALITY_PROBLEM_CODES.ncrNotAccepted]: 'NCR Not Accepted',
  [QUALITY_PROBLEM_CODES.ncrNotClosed]: 'NCR Not Closed',
  [QUALITY_PROBLEM_CODES.snagNotEditable]: 'Snag Not Editable',
  [QUALITY_PROBLEM_CODES.snagNotOpen]: 'Snag Not Open',
  [QUALITY_PROBLEM_CODES.snagNotAssigned]: 'Snag Not Assigned',
  [QUALITY_PROBLEM_CODES.snagNotRectified]: 'Snag Not Rectified',
  [QUALITY_PROBLEM_CODES.snagNotVerified]: 'Snag Not Verified',
  [QUALITY_PROBLEM_CODES.drawingRevisionSuperseded]: 'Drawing Revision Superseded',
  [QUALITY_PROBLEM_CODES.holdPointPredecessorUnreleased]: 'Hold Point Predecessor Unreleased',
  [QUALITY_PROBLEM_CODES.openCommentActions]: 'Open Comment Actions',
  [QUALITY_PROBLEM_CODES.checklistIncomplete]: 'Checklist Incomplete',
  [QUALITY_PROBLEM_CODES.itpLinkOrReasonRequired]: 'Plan Link Or Reason Required',
  [QUALITY_PROBLEM_CODES.noticePeriodNotMet]: 'Notice Period Not Met',
  [QUALITY_PROBLEM_CODES.slotInvalid]: 'Slot Invalid',
  [QUALITY_PROBLEM_CODES.geotaggedPhotoRequired]: 'Geotagged Photo Required',
  [QUALITY_PROBLEM_CODES.mirMasMismatch]: 'MIR Submittal Mismatch',
  [QUALITY_PROBLEM_CODES.ncrRcaIncomplete]: 'NCR RCA Incomplete',
  [QUALITY_PROBLEM_CODES.ncrReinspectionRequired]: 'NCR Reinspection Required',
  [QUALITY_PROBLEM_CODES.ncrBackchargeDecisionRequired]: 'NCR Backcharge Decision Required',
  [QUALITY_PROBLEM_CODES.snagRectificationPhotoRequired]: 'Snag Rectification Photo Required',
  [QUALITY_PROBLEM_CODES.authorityReportRequired]: 'Authority Report Required',
  [DOCUMENT_CONTROL_PROBLEM_CODES.resubmissionActionsOpen]: 'Approval Required',
  [DOCUMENT_CONTROL_PROBLEM_CODES.drawingReferenceMismatch]: 'Drawing Number Mismatch',
  [DOCUMENT_CONTROL_PROBLEM_CODES.filesUnclassified]: 'Files Not Classified',
  [DOCUMENT_CONTROL_PROBLEM_CODES.classificationLocked]: 'Classification Locked',
  [DOCUMENT_CONTROL_PROBLEM_CODES.reviewStampRequired]: 'Review Stamp Required',
  [DOCUMENT_CONTROL_PROBLEM_CODES.preSubmissionCheckFailed]: 'Pre-submission Check Failed',
  [DOCUMENT_CONTROL_PROBLEM_CODES.routeUnresolved]: 'No Consultant Can Take This',
  [DOCUMENT_CONTROL_PROBLEM_CODES.submittalFilesNotReady]: 'Submittal Files Not Ready',
  [DOCUMENT_CONTROL_PROBLEM_CODES.revisionInReview]: 'Revision In Review',
  [DOCUMENT_CONTROL_PROBLEM_CODES.submittalNoReviewer]: 'No Reviewer Available',
  [DOCUMENT_CONTROL_PROBLEM_CODES.submittalCopyNotReady]: 'File Still Being Prepared',
  [DOCUMENT_CONTROL_PROBLEM_CODES.submittalCopyRefused]: 'File Cannot Be Reviewed',
  [DOCUMENT_CONTROL_PROBLEM_CODES.submittalDrawingNotConverted]: 'Drawing Not Converted',
  [DOCUMENT_CONTROL_PROBLEM_CODES.pinAlreadyPlaced]: 'Already Pinned',
  [DOCUMENT_CONTROL_PROBLEM_CODES.pinNotCurrentRevision]: 'Not The Current Revision',
  [PROBLEM_CODES.revisionFileNotReady]: 'Revision File Not Ready',
  [PROBLEM_CODES.drawingPrintNotReady]: 'Print Copy Not Ready',
  [PROBLEM_CODES.drawingConversionNotConfirmed]: 'Converted Drawing Not Confirmed',
  [PROBLEM_CODES.drawingPrintUnavailable]: 'Drawing Cannot Be Printed',
  [PROBLEM_CODES.drawingPrintBusy]: 'Printing Busy',
  [PROBLEM_CODES.canonicalCopyRestartLimit]: 'Canonical Copy Restart Limit',
  [PROBLEM_CODES.revisionStateInvalid]: 'Revision State Invalid',
  [PROBLEM_CODES.staleVersion]: 'Stale Version',
  [PROBLEM_CODES.reviewDraftsChanged]: 'Review Drafts Changed',
  [PROBLEM_CODES.idempotencyInProgress]: 'Idempotency Request In Progress',
  [PROBLEM_CODES.idempotencyKeyReused]: 'Idempotency Key Reused',
  [PROBLEM_CODES.actingAsChanged]: 'Signed In As Somebody Else',
  [PROBLEM_CODES.siteSettingsReserved]: 'Reserved For The Client Or Host',
  [PROBLEM_CODES.preconditionRequired]: 'Precondition Required',
  [PROBLEM_CODES.stepNotOpen]: 'Step Not Open',
  [PROBLEM_CODES.outcomeNotAllowed]: 'Outcome Not Allowed',
  [PROBLEM_CODES.signatureRequired]: 'Signature Required',
  [PROBLEM_CODES.signatureSubjectNotVisible]: 'Signature Subject Not Visible',
  [PROBLEM_CODES.signatureEvidenceDamaged]: 'Signature Evidence Damaged',
  [PROBLEM_CODES.signatureChallengeExpired]: 'Signing Request Expired',
  [PROBLEM_CODES.signatureChallengeUsed]: 'Signing Request Used',
  [PROBLEM_CODES.signatureKeyUnavailable]: 'Signing Unavailable',
  [PROBLEM_CODES.recallNotAllowed]: 'Recall Not Allowed',
  [PROBLEM_CODES.decisionWouldStrandStep]: 'Decision Would Strand A Step',
  [PROBLEM_CODES.noEligibleAssignee]: 'No Eligible Assignee',
  [PROBLEM_CODES.assigneesUnchanged]: 'Assignees Unchanged',
  [PROBLEM_CODES.templateInvalid]: 'Template Invalid',
  [PROBLEM_CODES.noApplicableStep]: 'No Applicable Step',
  [PROBLEM_CODES.instanceNotAwaitingResubmission]: 'Instance Not Awaiting Resubmission',
  [PROBLEM_CODES.instanceAlreadyOpen]: 'Instance Already Open',
  [PROBLEM_CODES.instanceClosed]: 'Instance Closed',
  [PROBLEM_CODES.previousInstanceNotClosed]: 'Previous Instance Not Closed',
  [PROBLEM_CODES.previousInstanceRequired]: 'Previous Instance Required',
  [PROBLEM_CODES.previousInstanceAlreadyFollowed]: 'Previous Instance Already Followed',
  [PROBLEM_CODES.previousInstanceContractMismatch]: 'Previous Instance Contract Mismatch',
  [PROBLEM_CODES.factMissing]: 'Fact Missing',
  [PROBLEM_CODES.numberingPatternInvalid]: 'Numbering Pattern Invalid',
  [PROBLEM_CODES.documentTypeNotApplicable]: 'Document Type Not Applicable',
  [PROBLEM_CODES.documentTypeLocked]: 'Document Type Locked',
  [PROBLEM_CODES.documentStateInvalid]: 'Document State Invalid',
  [PROBLEM_CODES.documentAlreadySuperseded]: 'Document Already Superseded',
  [PROBLEM_CODES.documentAlreadyCurrent]: 'Document Already Current',
  [PROBLEM_CODES.documentDatesInvalid]: 'Document Dates Invalid',
  [PROBLEM_CODES.documentNumberRequired]: 'Document Number Required',
  [PROBLEM_CODES.personOffboarded]: 'Person Offboarded',
  [PROBLEM_CODES.personLastDayNotAllowed]: 'Last Day Not Allowed',
  [PROBLEM_CODES.documentTypeCodeDuplicate]: 'Document Type Code Duplicate',
  [PROBLEM_CODES.requirementLocked]: 'Requirement Locked',
  [PROBLEM_CODES.requirementDuplicate]: 'Requirement Duplicate',
  [PROBLEM_CODES.numberingPatternCollision]: 'Numbering Pattern Collision',
  [PROBLEM_CODES.numberingSchemeFrozen]: 'Numbering Scheme Frozen',
  [PROBLEM_CODES.numberingNumberTaken]: 'Numbering Number Taken',
  [PROBLEM_CODES.numberingValueMissing]: 'Numbering Value Missing',
  [PROBLEM_CODES.progressNodeNotLeaf]: 'Progress Node Is Not A Leaf',
  [PROBLEM_CODES.progressNodeHasEntries]: 'Progress Node Has Entries',
  [PROBLEM_CODES.progressNodeNotConfigured]: 'Progress Node Not Configured',
  [PROBLEM_CODES.progressStepOrderInvalid]: 'Progress Step Order Invalid',
  [PROBLEM_CODES.progressClaimBelowCertified]: 'Claim Below Certified',
  [PROBLEM_CODES.progressClaimSuperseded]: 'Claim Superseded',
  [PROBLEM_CODES.progressVerificationCommentRequired]: 'Verification Comment Required',
  [PROBLEM_CODES.progressHoldPointBlocked]: 'Hold Point Blocked',
  [PROBLEM_CODES.progressWeightIncomplete]: 'Weights Incomplete',
  [PROBLEM_CODES.progressWeightNotPositive]: 'Weight Out Of Range',
  [PROBLEM_CODES.progressWeightSumInvalid]: 'Weights Do Not Add Up',
  [PROBLEM_CODES.progressWeightSetNotDraft]: 'Weight Set Is Not A Draft',
  [PROBLEM_CODES.progressWbsEmpty]: 'No Work Breakdown',
  [PROBLEM_CODES.progressNoMainContractor]: 'No Main Contractor',
  [PROBLEM_CODES.baselineImportInvalid]: 'Programme File Has Faults',
  [PROBLEM_CODES.baselineImportFileUnusable]: 'Programme File Cannot Be Read',
  [PROBLEM_CODES.baselineImportCommitted]: 'Import Already Committed',
  [PROBLEM_CODES.baselineNoDraft]: 'No Draft Baseline',
  [PROBLEM_CODES.baselineLocked]: 'Baseline Is Locked',
  [PROBLEM_CODES.baselineNotSubmitted]: 'Baseline Not Submitted',
  [PROBLEM_CODES.baselineAlreadySubmitted]: 'Baseline Already Submitted',
  [PROBLEM_CODES.baselineNotApproved]: 'Baseline Without No-Objection',
  [PROBLEM_CODES.baselineChanged]: 'Baseline Changed',
  [PROBLEM_CODES.baselineNoActiveWeights]: 'No Weights In Force',
  [PROBLEM_CODES.baselineReasonRequired]: 'Reason Required',
  [PROBLEM_CODES.baselineNotLocked]: 'Baseline Not Locked',
  [PROBLEM_CODES.milestoneDuplicate]: 'Milestone Duplicate',
  [PROBLEM_CODES.baselineAlreadyAcknowledged]: 'Already Acknowledged',
  [PROBLEM_CODES.methodNotAllowed]: 'Method Not Allowed',
  [PROBLEM_CODES.payloadTooLarge]: 'Payload Too Large',
  [PROBLEM_CODES.uriTooLong]: 'URI Too Long',
  [PROBLEM_CODES.unsupportedMediaType]: 'Unsupported Media Type',
  [PROBLEM_CODES.internalError]: 'Internal Server Error',
  [PROBLEM_CODES.serviceUnavailable]: 'Service Unavailable',
  [PROBLEM_CODES.sessionExpired]: 'Session Expired',
  [PROBLEM_CODES.sessionRevoked]: 'Session Revoked',
  [PROBLEM_CODES.stepUpRequired]: 'Step-up Required',
  [PROBLEM_CODES.companyNotChosen]: 'Company Not Chosen',
  [PROBLEM_CODES.csrfRejected]: 'CSRF Rejected',
  [PROBLEM_CODES.sessionStoreUnavailable]: 'Session Store Unavailable',
  [PROBLEM_CODES.identityProviderUnavailable]: 'Identity Provider Unavailable',
  [PROBLEM_CODES.sessionKeyUnavailable]: 'Session Key Unavailable',
  [PROBLEM_CODES.loginBusy]: 'Login Busy',
  [PROBLEM_CODES.stampImageInvalid]: 'Stamp Image Refused',
  [PROBLEM_CODES.stampPurposeTaken]: 'Stamp Already Exists',
  [PROBLEM_CODES.stampStateInvalid]: 'Stamp State Does Not Allow This',
  [PROBLEM_CODES.stampNeedsSignatory]: 'Stamp Has No Signatory',
};

const GENERIC_SERVER_DETAIL =
  'An unexpected error occurred. Quote the requestId when contacting support.';

function codeForStatus(status: number): ProblemCode {
  switch (status) {
    case 401:
      return PROBLEM_CODES.unauthorized;
    case 403:
      return PROBLEM_CODES.forbidden;
    case 404:
      return PROBLEM_CODES.notFound;
    case 405:
      return PROBLEM_CODES.methodNotAllowed;
    case 413:
      return PROBLEM_CODES.payloadTooLarge;
    case 414:
      return PROBLEM_CODES.uriTooLong;
    case 415:
      return PROBLEM_CODES.unsupportedMediaType;
    case 503:
      return PROBLEM_CODES.serviceUnavailable;
    default:
      return status >= 500 ? PROBLEM_CODES.internalError : PROBLEM_CODES.badRequest;
  }
}

function build(
  code: DomainProblemCode,
  status: number,
  detail: string,
  context: ProblemContext,
  extra: Partial<Pick<ProblemDetails, 'errors' | 'params'>> = {},
): MappedProblem {
  return {
    problem: {
      type: problemTypeUri(code),
      title: TITLES[code],
      status,
      detail,
      instance: context.instance,
      code,
      requestId: context.requestId,
      ...extra,
    },
    logLevel: status >= 500 ? 'error' : 'warn',
  };
}

interface ClientFailure {
  readonly status: number;
  readonly detail: string;
}

/**
 * Fixed client-facing wording for the Fastify errors a caller can trigger.
 * Framework messages are never echoed: they can name internals (limits, parser
 * details), so the text is ours and the original error goes to the logs only.
 */
const FASTIFY_CLIENT_FAILURES: Readonly<Record<string, ClientFailure>> = {
  FST_ERR_CTP_INVALID_JSON_BODY: { status: 400, detail: 'The request body is not valid JSON.' },
  FST_ERR_CTP_EMPTY_JSON_BODY: { status: 400, detail: 'The request body must not be empty.' },
  FST_ERR_CTP_INVALID_CONTENT_LENGTH: {
    status: 400,
    detail: 'The Content-Length header does not match the request body.',
  },
  FST_ERR_CTP_BODY_TOO_LARGE: { status: 413, detail: 'The request body is too large.' },
  FST_ERR_CTP_INVALID_MEDIA_TYPE: {
    status: 415,
    detail: 'The request media type is not supported.',
  },
  FST_ERR_BAD_URL: { status: 400, detail: 'The request URL is malformed.' },
  FST_ERR_INVALID_URL: { status: 400, detail: 'The request URL is malformed.' },
  FST_ERR_MAX_PARAM_LENGTH: { status: 414, detail: 'A URL parameter is too long.' },
};

const GENERIC_CLIENT_DETAILS: Readonly<Record<number, string>> = {
  400: 'The request could not be understood.',
  401: 'Authentication is required.',
  403: 'You are not permitted to perform this action.',
  404: 'The requested resource was not found.',
  405: 'The method is not allowed for this resource.',
  408: 'The request timed out.',
  413: 'The request body is too large.',
  414: 'The request URL is too long.',
  415: 'The request media type is not supported.',
  429: 'Too many requests. Try again later.',
};
const FALLBACK_CLIENT_DETAIL = 'The request could not be processed.';

const genericClientDetail = (status: number): string =>
  GENERIC_CLIENT_DETAILS[status] ?? FALLBACK_CLIENT_DETAIL;

/** Reads a string property off an unknown thrown value without trusting its shape. */
function stringProperty(exception: unknown, key: string): string | undefined {
  if (typeof exception !== 'object' || exception === null || !(key in exception)) {
    return undefined;
  }
  const value: unknown = Reflect.get(exception, key);
  return typeof value === 'string' ? value : undefined;
}

/** Fastify raises plain errors carrying `statusCode` (and a `FST_ERR_*` code) for bad requests. */
function clientStatusOf(exception: unknown): number | undefined {
  if (typeof exception !== 'object' || exception === null || !('statusCode' in exception)) {
    return undefined;
  }
  const { statusCode } = exception;
  return typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500
    ? statusCode
    : undefined;
}

/**
 * Pure mapping from anything thrown to an RFC 9457 problem. Only text we wrote
 * (or a client-facing `DomainError`'s deliberately safe message) reaches the client; every
 * framework error gets fixed wording and every unrecognised error becomes a
 * generic 500. Internals stay in the logs.
 */
export function mapExceptionToProblem(exception: unknown, context: ProblemContext): MappedProblem {
  if (exception instanceof DomainError) {
    // A 5xx is our fault, not the caller's: its wording may name internals (a scope helper, a
    // storage invariant), so the client gets the fixed line, as for any other 5xx. The original
    // message stays in the log (`err` in the exception filter).
    const detail = exception.status >= 500 ? GENERIC_SERVER_DETAIL : exception.message;
    // `clientParams` are values the throwing code chose for the client, so a 5xx never carries them.
    const params = exception.status >= 500 ? undefined : exception.clientParams;
    const errors = exception.status >= 500 ? undefined : exception.fieldErrors;
    return build(exception.code, exception.status, detail, context, {
      ...(params === undefined ? {} : { params }),
      ...(errors === undefined ? {} : { errors: [...errors] }),
    });
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    if (status >= 500) {
      return build(codeForStatus(status), status, GENERIC_SERVER_DETAIL, context);
    }
    // Nest wraps Fastify's 4xx errors (bad JSON, body too large, ...) and keeps the original as `cause`.
    return clientProblem(status, stringProperty(exception.cause, 'code'), context);
  }
  const clientStatus = clientStatusOf(exception);
  if (clientStatus !== undefined) {
    return clientProblem(clientStatus, stringProperty(exception, 'code'), context);
  }
  // A statement that ran out of time is worth retrying, unlike a defect. The filter logs it.
  if (isStatementTimeout(exception)) {
    return build(PROBLEM_CODES.serviceUnavailable, 503, GENERIC_SERVER_DETAIL, context);
  }
  return build(PROBLEM_CODES.internalError, 500, GENERIC_SERVER_DETAIL, context);
}

/** A 4xx the caller caused: known Fastify codes get fixed wording, anything else a generic line for its status. */
function clientProblem(
  status: number,
  fastifyCode: string | undefined,
  context: ProblemContext,
): MappedProblem {
  const known = fastifyCode === undefined ? undefined : FASTIFY_CLIENT_FAILURES[fastifyCode];
  const resolved = known ?? { status, detail: genericClientDetail(status) };
  return build(codeForStatus(resolved.status), resolved.status, resolved.detail, context);
}
