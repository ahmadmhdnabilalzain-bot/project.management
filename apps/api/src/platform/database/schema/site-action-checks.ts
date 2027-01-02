import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { ACTION_CHECK_RESULTS, MAX_MEETING_TEXT_LENGTH } from '@pm/contracts';
import { grtChildPolicies } from '../../grants/grt-table.js';
import { inList, tenantIdColumn } from './common.js';
import { currentPartyOrgId } from './current-scope.js';
import { meetings } from './site-meetings.js';
import { meetingActions } from './site-minutes.js';

const textLimit = sql.raw(String(MAX_MEETING_TEXT_LENGTH));

const keys = () => ({
  id: uuid('id').primaryKey(),
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  ownerOrgId: uuid('owner_org_id').notNull(),
});

/** Each time the checker looked: added to and never changed. */
export const actionChecks = pgTable(
  'action_checks',
  {
    ...keys(),
    actionId: uuid('action_id').notNull(),
    /** The meeting it was checked at, when it was. */
    meetingId: uuid('meeting_id'),
    checkDate: date('check_date').notNull(),
    result: text('result').notNull(),
    note: text('note'),
    nextCheckOn: date('next_check_on'),
    byOrgId: uuid('by_org_id').notNull(),
    byUserId: uuid('by_user_id').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'action_checks_action_fk',
      columns: [table.tenantId, table.projectId, table.actionId, table.ownerOrgId],
      foreignColumns: [
        meetingActions.tenantId,
        meetingActions.projectId,
        meetingActions.id,
        meetingActions.ownerOrgId,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'action_checks_parent_fk',
      columns: [table.tenantId, table.projectId, table.actionId],
      foreignColumns: [meetingActions.tenantId, meetingActions.projectId, meetingActions.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'action_checks_meeting_fk',
      columns: [table.tenantId, table.projectId, table.meetingId],
      foreignColumns: [meetings.tenantId, meetings.projectId, meetings.id],
    }).onDelete('restrict'),
    check('action_checks_result_valid', inList(table.result, ACTION_CHECK_RESULTS)),
    check(
      'action_checks_next_only_when_not_done',
      sql`${table.nextCheckOn} is null or ${table.result} <> 'done'`,
    ),
    check('action_checks_note_length', sql`length(${table.note}) <= ${textLimit}`),
    index('action_checks_record_idx').on(table.tenantId, table.actionId, table.at),
    ...grtChildPolicies({ ...table, parentId: table.actionId }, 'meeting_action'),
    // Only the checking company records a check, in its own name.
    pgPolicy('action_checks_checker_inserter', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.byOrgId} = ${currentPartyOrgId} and exists (select 1 from meeting_actions a where a.tenant_id = ${table.tenantId} and a.id = ${table.actionId} and a.check_org_id = ${currentPartyOrgId})`,
    }),
  ],
).enableRLS();
