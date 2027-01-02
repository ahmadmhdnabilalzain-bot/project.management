import { complianceRequirementChangedV1 } from './compliance/requirement-changed.v1.js';
import { authorityRequirementRemovedFromGateV1 } from './authority/requirement-removed-from-gate.v1.js';
import { blockerRaisedV1 } from './blockers/blocker-raised.v1.js';
import { blockerStatusChangedV1 } from './blockers/blocker-status-changed.v1.js';
import type { EventContract } from './contract.js';
import { documentCanonicalCopyRequestedV1 } from './documents/document-canonical-copy-requested.v1.js';
import { rfiChangedV1 } from './document-control/rfi-changed.v1.js';
import { chatMessagePostedV1 } from './chat/chat-message-posted.v1.js';
import { drawingRevisionSharedV1 } from './drawing/drawing-revision-shared.v1.js';
import { documentDrawingConversionRequestedV1 } from './documents/document-drawing-conversion-requested.v1.js';
import { documentExportRequestedV1 } from './documents/document-export-requested.v1.js';
import { documentGeneratedV1 } from './documents/document-generated.v1.js';
import { documentRenderAgainRequestedV1 } from './documents/document-render-again-requested.v1.js';
import { documentRenderRequestedV1 } from './documents/document-render-requested.v1.js';
import { documentSendRequestedV1 } from './documents/document-send-requested.v1.js';
import { documentOcrRequestedV1 } from './documents/document-ocr-requested.v1.js';
import { documentTextRequestedV1 } from './documents/document-text-requested.v1.js';
import { secondFactorRemovedV1 } from './identity/second-factor-removed.v1.js';
import { secondFactorResetRequestedV1 } from './identity/second-factor-reset-requested.v1.js';
import { participantActivatedV1 } from './tenancy/participant-activated.v1.js';
import { companyAdministratorInvitedV1 } from './tenancy/company-administrator-invited.v1.js';
import { projectSeatRemovedByHostV1 } from './tenancy/project-seat-removed-by-host.v1.js';
import { companyInvitationRenewedV1 } from './tenancy/company-invitation-renewed.v1.js';
import { paymentClaimReminderDueV1 } from './payment-claims/payment-claim-reminder-due.v1.js';
import { paymentClaimSteppedV1 } from './payment-claims/payment-claim-stepped.v1.js';
import { contractCommercialChangedV1 } from './contract/contract-commercial-changed.v1.js';
import { contractCreatedV1 } from './contract/contract-created.v1.js';
import { contractDateAdjustedV1 } from './contract/contract-date-adjusted.v1.js';
import { contractPartyChangedV1 } from './contract/contract-party-changed.v1.js';
import { baselineProgrammeLockedV1 } from './progress/baseline-programme-locked.v1.js';
import { progressEntryRecordedV1 } from './progress/progress-entry-recorded.v1.js';
import { progressWeightSetActivatedV1 } from './progress/progress-weight-set-activated.v1.js';
import { progressNodeCertifiedV1 } from './progress/progress-node-certified.v1.js';
import { meetingActionFlaggedV1 } from './site/meeting-action-flagged.v1.js';
import { meetingActionChangedV1 } from './site/meeting-action-changed.v1.js';
import { meetingActionCancelledV1 } from './site/meeting-action-cancelled.v1.js';
import { meetingActionSentBackV1 } from './site/meeting-action-sent-back.v1.js';
import {
  progressAlertClearedV1,
  progressAlertRaisedV1,
  progressAlertRunRecordedV1,
} from './progress/progress-alert.v1.js';
import { meetingChangedV1 } from './site/meeting-changed.v1.js';
import { meetingSeriesEndedV1 } from './site/meeting-series-ended.v1.js';
import { meetingSeriesInvitedV1 } from './site/meeting-series-invited.v1.js';
import { weatherObservedV1 } from './site/weather-observed.v1.js';
import { variationChangedV1 } from './variations/variation-changed.v1.js';
import { formVersionPublishedV1 } from './forms/form-version-published.v1.js';
import { workflowClosedV1 } from './workflow/workflow-closed.v1.js';
import { workflowReturnedV1 } from './workflow/workflow-returned.v1.js';
import { workflowSlaBreachedV1 } from './workflow/workflow-sla-breached.v1.js';
import { workflowStepDeemedWithheldV1 } from './workflow/workflow-step-deemed-withheld.v1.js';
import { workflowStepDecidedV1 } from './workflow/workflow-step-decided.v1.js';
import { workflowStepOpenedV1 } from './workflow/workflow-step-opened.v1.js';
import { workflowStepReminderDueV1 } from './workflow/workflow-step-reminder-due.v1.js';
import { ncrClosedV1 } from './quality/ncr-closed.v1.js';
import { ncrIssuedV1 } from './quality/ncr-issued.v1.js';

export * from './canonical-json.js';
export * from './contract-rules.js';
export * from './contract.js';
export * from './envelope.js';
export { contractCommercialChangedV1 } from './contract/contract-commercial-changed.v1.js';
export { contractDateAdjustedV1 } from './contract/contract-date-adjusted.v1.js';
export { contractCreatedV1 } from './contract/contract-created.v1.js';
export { contractPartyChangedV1 } from './contract/contract-party-changed.v1.js';
export {
  complianceRequirementChangedV1,
  REQUIREMENT_CHANGE_KINDS,
  type RequirementChangeKind,
} from './compliance/requirement-changed.v1.js';
export { baselineProgrammeLockedV1 } from './progress/baseline-programme-locked.v1.js';
export { progressEntryRecordedV1 } from './progress/progress-entry-recorded.v1.js';
export { progressWeightSetActivatedV1 } from './progress/progress-weight-set-activated.v1.js';
export { progressNodeCertifiedV1 } from './progress/progress-node-certified.v1.js';
export {
  progressAlertClearedV1,
  progressAlertRaisedV1,
  progressAlertRunRecordedV1,
} from './progress/progress-alert.v1.js';
export { secondFactorRemovedV1 } from './identity/second-factor-removed.v1.js';
export { secondFactorResetRequestedV1 } from './identity/second-factor-reset-requested.v1.js';
export { documentCanonicalCopyRequestedV1 } from './documents/document-canonical-copy-requested.v1.js';
export { RFI_CHANGES, rfiChangedV1 } from './document-control/rfi-changed.v1.js';
export { chatMessagePostedV1 } from './chat/chat-message-posted.v1.js';
export { drawingRevisionSharedV1 } from './drawing/drawing-revision-shared.v1.js';
export { documentDrawingConversionRequestedV1 } from './documents/document-drawing-conversion-requested.v1.js';
export { documentExportRequestedV1 } from './documents/document-export-requested.v1.js';
export { documentGeneratedV1 } from './documents/document-generated.v1.js';
export { documentRenderAgainRequestedV1 } from './documents/document-render-again-requested.v1.js';
export { documentRenderRequestedV1 } from './documents/document-render-requested.v1.js';
export { documentSendRequestedV1 } from './documents/document-send-requested.v1.js';
export { documentTextRequestedV1 } from './documents/document-text-requested.v1.js';
export { documentOcrRequestedV1 } from './documents/document-ocr-requested.v1.js';
export { participantActivatedV1 } from './tenancy/participant-activated.v1.js';
export { companyAdministratorInvitedV1 } from './tenancy/company-administrator-invited.v1.js';
export { projectSeatRemovedByHostV1 } from './tenancy/project-seat-removed-by-host.v1.js';
export { companyInvitationRenewedV1 } from './tenancy/company-invitation-renewed.v1.js';
export { paymentClaimReminderDueV1 } from './payment-claims/payment-claim-reminder-due.v1.js';
export { paymentClaimSteppedV1 } from './payment-claims/payment-claim-stepped.v1.js';
export { ncrClosedV1 } from './quality/ncr-closed.v1.js';
export { ncrIssuedV1 } from './quality/ncr-issued.v1.js';
export { authorityRequirementRemovedFromGateV1 } from './authority/requirement-removed-from-gate.v1.js';
export { blockerRaisedV1 } from './blockers/blocker-raised.v1.js';
export { blockerStatusChangedV1 } from './blockers/blocker-status-changed.v1.js';
export { meetingActionFlaggedV1 } from './site/meeting-action-flagged.v1.js';
export { meetingActionChangedV1 } from './site/meeting-action-changed.v1.js';
export { meetingActionCancelledV1 } from './site/meeting-action-cancelled.v1.js';
export { meetingActionSentBackV1 } from './site/meeting-action-sent-back.v1.js';
export { MEETING_CHANGES, meetingChangedV1 } from './site/meeting-changed.v1.js';
export { meetingSeriesEndedV1 } from './site/meeting-series-ended.v1.js';
export { meetingSeriesInvitedV1 } from './site/meeting-series-invited.v1.js';
export { weatherObservedV1 } from './site/weather-observed.v1.js';
export { variationChangedV1 } from './variations/variation-changed.v1.js';
export { formVersionPublishedV1 } from './forms/form-version-published.v1.js';
export { workflowClosedV1 } from './workflow/workflow-closed.v1.js';
export { workflowReturnedV1 } from './workflow/workflow-returned.v1.js';
export { workflowSlaBreachedV1 } from './workflow/workflow-sla-breached.v1.js';
export { workflowStepDeemedWithheldV1 } from './workflow/workflow-step-deemed-withheld.v1.js';
export { workflowStepDecidedV1 } from './workflow/workflow-step-decided.v1.js';
export { workflowStepOpenedV1 } from './workflow/workflow-step-opened.v1.js';
export { workflowStepReminderDueV1 } from './workflow/workflow-step-reminder-due.v1.js';

/**
 * Every event contract, by type. The producer helper refuses a type that is not
 * listed here (ADR-0013 D6); `contract-rules.test.ts` walks this list.
 */
export const EVENT_CONTRACTS: readonly EventContract[] = [
  ncrClosedV1,
  ncrIssuedV1,
  contractCommercialChangedV1,
  contractCreatedV1,
  contractDateAdjustedV1,
  contractPartyChangedV1,
  complianceRequirementChangedV1,
  baselineProgrammeLockedV1,
  progressEntryRecordedV1,
  progressWeightSetActivatedV1,
  progressNodeCertifiedV1,
  progressAlertClearedV1,
  progressAlertRaisedV1,
  progressAlertRunRecordedV1,
  authorityRequirementRemovedFromGateV1,
  blockerRaisedV1,
  blockerStatusChangedV1,
  documentCanonicalCopyRequestedV1,
  drawingRevisionSharedV1,
  documentDrawingConversionRequestedV1,
  documentGeneratedV1,
  documentExportRequestedV1,
  rfiChangedV1,
  chatMessagePostedV1,
  documentRenderAgainRequestedV1,
  documentRenderRequestedV1,
  documentSendRequestedV1,
  documentTextRequestedV1,
  documentOcrRequestedV1,
  secondFactorResetRequestedV1,
  secondFactorRemovedV1,
  participantActivatedV1,
  meetingActionFlaggedV1,
  meetingActionChangedV1,
  meetingActionCancelledV1,
  meetingActionSentBackV1,
  paymentClaimReminderDueV1,
  paymentClaimSteppedV1,
  meetingChangedV1,
  meetingSeriesEndedV1,
  meetingSeriesInvitedV1,
  companyAdministratorInvitedV1,
  projectSeatRemovedByHostV1,
  companyInvitationRenewedV1,
  weatherObservedV1,
  variationChangedV1,
  formVersionPublishedV1,
  workflowClosedV1,
  workflowReturnedV1,
  workflowSlaBreachedV1,
  workflowStepDecidedV1,
  workflowStepDeemedWithheldV1,
  workflowStepOpenedV1,
  workflowStepReminderDueV1,
];

export function findEventContract(type: string): EventContract | undefined {
  return EVENT_CONTRACTS.find((contract) => contract.type === type);
}
