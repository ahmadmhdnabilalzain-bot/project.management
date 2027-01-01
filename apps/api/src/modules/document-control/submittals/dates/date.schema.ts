/**
 * The history of the dates of a submittal (design `specified-against-submitted.md` §3.3). The two
 * dates on a revision stay as first given; the date in force is the latest row that moved one.
 * Rows are only added: `pm_app` is granted no update and no delete.
 */
import { SUBMITTAL_DATE_KINDS } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { inList, tenantIdColumn } from '../../../../platform/database/schema/common.js';
import { currentPartyOrgId } from '../../../../platform/database/schema/current-scope.js';
import { organisations } from '../../../../platform/database/schema/organisations.js';
import { users } from '../../../../platform/database/schema/users.js';
import {
  grtChildPolicies,
  grtCopyReadsOnlyPolicies,
} from '../../../../platform/grants/grt-table.js';
import { APP_ROLE } from '../../../../platform/grants/grant-roles.js';
import { SUBMITTAL_REVISION_RECORD_TYPE, submittalRevisions } from '../submittal.schema.js';

export const submittalDateEvents = pgTable(
  'submittal_date_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    revisionId: uuid('revision_id').notNull(),
    /** 1, 2, 3 … within the revision: two changes made at once cannot both be written. */
    seq: integer('seq').notNull(),
    kind: text('kind').notNull(),
    dateBefore: date('date_before').notNull(),
    dateAfter: date('date_after').notNull(),
    reason: text('reason'),
    byUserId: uuid('by_user_id').notNull(),
    /** The company that wrote the row. Row security holds it to the writer's own. */
    byOrgId: uuid('by_org_id').notNull(),
    /** The company that submitted: only it asks for more time, and only others answer. */
    ownerOrgId: uuid('owner_org_id').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('submittal_date_events_seq_uq').on(table.tenantId, table.revisionId, table.seq),
    // The key a part of a GRT record is declared with.
    foreignKey({
      name: 'submittal_date_events_revision_fk',
      columns: [table.tenantId, table.projectId, table.revisionId],
      foreignColumns: [
        submittalRevisions.tenantId,
        submittalRevisions.projectId,
        submittalRevisions.id,
      ],
    }),
    // The owner named is the revision's own, so the sides cannot be swapped.
    foreignKey({
      name: 'submittal_date_events_owner_fk',
      columns: [table.tenantId, table.projectId, table.ownerOrgId, table.revisionId],
      foreignColumns: [
        submittalRevisions.tenantId,
        submittalRevisions.projectId,
        submittalRevisions.ownerOrgId,
        submittalRevisions.id,
      ],
    }),
    foreignKey({
      name: 'submittal_date_events_by_user_fk',
      columns: [table.tenantId, table.byUserId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'submittal_date_events_by_org_fk',
      columns: [table.tenantId, table.byOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }),
    check('submittal_date_events_kind_valid', inList(table.kind, SUBMITTAL_DATE_KINDS)),
    // A date only ever moves later.
    check('submittal_date_events_later', sql`${table.dateAfter} > ${table.dateBefore}`),
    check(
      'submittal_date_events_reason_given',
      sql`${table.kind} = 'extension_granted' or coalesce(btrim(${table.reason}), '') <> ''`,
    ),
    check(
      'submittal_date_events_side',
      sql`(${table.kind} = 'extension_requested') = (${table.byOrgId} = ${table.ownerOrgId})`,
    ),
    ...grtChildPolicies({ ...table, parentId: table.revisionId }, SUBMITTAL_REVISION_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, {
      type: SUBMITTAL_REVISION_RECORD_TYPE,
      id: table.revisionId,
    }),
    pgPolicy('written_as_own_company', {
      as: 'restrictive',
      for: 'insert',
      to: APP_ROLE,
      withCheck: sql`${table.byOrgId} = ${currentPartyOrgId}`,
    }),
    // The job for late resubmissions: which revision and which date, and no reason.
    pgPolicy('date_event_for_tick', { for: 'select', to: 'pm_timer', using: sql`true` }),
  ],
).enableRLS();

/** That a late date has been told of, once for each week it stays late. Written by the job. */
export const submittalDateNotices = pgTable(
  'submittal_date_notices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    revisionId: uuid('revision_id').notNull(),
    dueOn: date('due_on').notNull(),
    weekNo: integer('week_no').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('submittal_date_notices_once_uq').on(
      table.tenantId,
      table.revisionId,
      table.dueOn,
      table.weekNo,
    ),
    foreignKey({
      name: 'submittal_date_notices_revision_fk',
      columns: [table.tenantId, table.projectId, table.revisionId],
      foreignColumns: [
        submittalRevisions.tenantId,
        submittalRevisions.projectId,
        submittalRevisions.id,
      ],
    }),
    ...grtChildPolicies({ ...table, parentId: table.revisionId }, SUBMITTAL_REVISION_RECORD_TYPE),
    ...grtCopyReadsOnlyPolicies(table, {
      type: SUBMITTAL_REVISION_RECORD_TYPE,
      id: table.revisionId,
    }),
    pgPolicy('date_notice_for_tick', { for: 'select', to: 'pm_timer', using: sql`true` }),
  ],
).enableRLS();
