import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { tenantIdColumn, tenantPolicy } from '../../../../platform/database/schema/common.js';
import { leasedJobColumns } from '../../../../platform/events/consumers/leased-job-store.js';

/**
 * One mail about one notification, and the job that sends it. It holds ids only: no address, no
 * subject and no text. It repeats what the sender needs of the notification, because that row is
 * read by its recipient alone and the worker is nobody.
 */
export const notificationDeliveries = pgTable(
  'notification_delivery',
  {
    ...leasedJobColumns(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id'),
    ownerOrgId: uuid('owner_org_id').notNull(),
    recipientUserId: uuid('recipient_user_id').notNull(),
    eventId: uuid('event_id').notNull(),
    class: text('class').notNull(),
    recordType: text('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    /** Why a job that succeeded sent nothing. */
    suppressReason: text('suppress_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (table) => [tenantPolicy(table)],
).enableRLS();
