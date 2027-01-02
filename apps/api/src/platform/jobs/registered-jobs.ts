import { assistantRetentionJob } from '../../modules/assistant/chat/retention.job.js';
import { aiBudgetSweepJob } from '../../modules/assistant/budget/budget-sweep.job.js';
import { attachmentRescanJob } from '../../modules/attachments/attachment.rescan.job.js';
import { attachmentOrphanSweepJob } from '../../modules/attachments/attachment.orphan-sweep.job.js';
import { exportCleanupJob } from '../../modules/exports/export.cleanup.job.js';
import { contactErasureJob } from '../../modules/document-control/sends/contact-erasure.job.js';
import { paymentClaimReminderJob } from '../../modules/payment-claims/payment-claim.reminder.job.js';
import { alertEvaluationJob } from '../../modules/progress/alerts/alert-evaluation.job.js';
import { dailyReportLockJob } from '../../modules/site/reports/report-lock.job.js';
import { dailyReportGapJob } from '../../modules/site/reports/report-gap.job.js';
import { seriesReconcileJob } from '../../modules/progress/series/series-reconcile.job.js';
import { workflowTimerSweepJob } from '../../modules/platform/workflow/timer-sweep.job.js';
import { meetingGenerationJob } from '../../modules/site/meetings/meeting-generation.job.js';
import { auditVerificationJob } from '../audit/audit-verification.job.js';
import { idempotencyPurgeJob } from '../idempotency/idempotency-purge.job.js';
import type { JobDefinition } from './define-job.js';

/**
 * Every recurring job of the application. A module adds its `*.job.ts` definition here;
 * `registered-jobs.test.ts` fails on one that is missing.
 */
export const REGISTERED_JOBS: readonly JobDefinition[] = [
  aiBudgetSweepJob,
  assistantRetentionJob,
  attachmentOrphanSweepJob,
  attachmentRescanJob,
  contactErasureJob,
  exportCleanupJob,
  workflowTimerSweepJob,
  paymentClaimReminderJob,
  dailyReportLockJob,
  dailyReportGapJob,
  auditVerificationJob,
  idempotencyPurgeJob,
  meetingGenerationJob,
  alertEvaluationJob,
  seriesReconcileJob,
];
