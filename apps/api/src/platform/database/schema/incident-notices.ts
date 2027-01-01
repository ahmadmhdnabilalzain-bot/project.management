import { NOTICE_LIMITS, NOTICE_METHODS, NOTICE_STATUSES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from './common.js';
import { incidents } from './incidents.js';
import { tenantProjectScope } from './permits.js';
import { users } from './users.js';

const instant = (name: string) => timestamp(name, { withTimezone: true });

/**
 * One time limit an incident started (design `04-hse-incidents.md` §3.6, class WSH). The rule is
 * copied onto the row, so a later pack never rewrites what was computed.
 */
export const incidentAuthorityNotices = pgTable(
  'incident_authority_notices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    incidentId: uuid('incident_id').notNull(),
    ruleKey: text('rule_key').notNull(),
    step: smallint('step').notNull(),
    packId: text('pack_id').notNull(),
    packVersion: text('pack_version').notNull(),
    sourceTitle: text('source_title').notNull(),
    sourceUrl: text('source_url').notNull(),
    mark: text('mark').notNull(),
    recipients: text('recipients').array().notNull(),
    durationAmount: integer('duration_amount'),
    durationUnit: text('duration_unit'),
    triggerAt: instant('trigger_at').notNull(),
    dueAt: instant('due_at'),
    calendarConfirmed: boolean('calendar_confirmed').notNull(),
    status: text('status').notNull().default('pending'),
    sentAt: instant('sent_at'),
    sentBy: uuid('sent_by'),
    method: text('method'),
    referenceNo: text('reference_no'),
    notRequiredReason: text('not_required_reason'),
    decidedBy: uuid('decided_by'),
    decidedAt: instant('decided_at'),
    updatedAt: instant('updated_at').notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    index('incident_notices_incident_idx').on(table.tenantId, table.projectId, table.incidentId),
    uniqueIndex('incident_notices_live_uq')
      .on(table.tenantId, table.incidentId, table.ruleKey, table.step)
      .where(sql`${table.status} <> 'superseded'`),
    foreignKey({
      name: 'incident_notices_incident_fk',
      columns: [table.tenantId, table.projectId, table.incidentId],
      foreignColumns: [incidents.tenantId, incidents.projectId, incidents.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'incident_notices_sent_by_fk',
      columns: [table.tenantId, table.sentBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'incident_notices_decided_by_fk',
      columns: [table.tenantId, table.decidedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    check('incident_notices_status_valid', inList(table.status, NOTICE_STATUSES)),
    check('incident_notices_method_valid', inList(table.method, NOTICE_METHODS)),
    check(
      'incident_notices_mark_valid',
      sql`${table.mark} in ('official_source_named', 'unverified')`,
    ),
    check(
      'incident_notices_sent_complete',
      sql`(${table.status} = 'sent') = (${table.sentAt} is not null and ${table.method} is not null)`,
    ),
    check(
      'incident_notices_not_required_has_reason',
      // A superseded row keeps the reason it was once given.
      sql`case ${table.status} when 'not_required' then ${table.notRequiredReason} is not null when 'superseded' then true else ${table.notRequiredReason} is null end`,
    ),
    check(
      'incident_notices_text_length',
      sql.raw(
        `coalesce(char_length("reference_no"), 0) <= ${String(NOTICE_LIMITS.reference)} and coalesce(char_length("not_required_reason"), 0) <= ${String(NOTICE_LIMITS.reason)}`,
      ),
    ),
    tenantProjectScope(table),
  ],
);
