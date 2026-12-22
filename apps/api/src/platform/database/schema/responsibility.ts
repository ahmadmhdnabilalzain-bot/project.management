import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { trades } from '../../../modules/roster/roster.schema.js';
import { actorForeignKeys } from './actor-keys.js';
import { actorColumns, inList, tenantIdColumn } from './common.js';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { participants } from './participants.js';
import { locationNodes, wbsNodes } from './project-structure.js';
import { projects } from './projects.js';

export const RESPONSIBILITY_KINDS = [
  'blocker_holder',
  'escalation_contact',
  'default_reviewer',
] as const;
export const RESPONSIBILITY_STATUSES = ['active', 'retired'] as const;

/** Stands for "the whole project" in the one-active-row index. */
const NO_ZONE = sql.raw(`'00000000-0000-0000-0000-000000000000'::uuid`);

const instant = (name: string) => timestamp(name, { withTimezone: true });
/** Milliseconds, as a list cursor carries them: rows of one transaction then tie and sort by id. */
const stamped = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });
const scoped = (table: {
  readonly tenantId: Parameters<typeof sql>[1];
  readonly projectId: Parameters<typeof sql>[1];
}) => sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;

/**
 * Which company answers for a trade or a work package (design
 * `docs/design/responsibility-matrix.md` section 2). Class WSH: the database enforces tenant and
 * project, the module narrows by party. No money, no contract and no person, and no row-level
 * security policy may read it (R-RM-8).
 */
export const responsibilityRows = pgTable(
  'responsibility_rows',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    kind: text('kind').notNull(),
    /** Exactly one of `tradeId` and `wbsNodeId`. */
    tradeId: uuid('trade_id'),
    wbsNodeId: uuid('wbs_node_id'),
    /** `null`: the whole project. */
    lbsNodeId: uuid('lbs_node_id'),
    responsibleParticipantId: uuid('responsible_participant_id').notNull(),
    note: text('note'),
    status: text('status').notNull().default('active'),
    retiredReason: text('retired_reason'),
    ...actorColumns(),
    createdAt: stamped('created_at').notNull().defaultNow(),
    updatedAt: stamped('updated_at').notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
    deletedAt: instant('deleted_at'),
  },
  (table) => [
    unique('responsibility_rows_tenant_project_id_uq').on(
      table.tenantId,
      table.projectId,
      table.id,
    ),
    uniqueIndex('responsibility_rows_scope_uq')
      .on(
        table.tenantId,
        table.projectId,
        table.kind,
        sql`coalesce(${table.tradeId}, ${table.wbsNodeId})`,
        sql`(${table.tradeId} is null)`,
        sql`coalesce(${table.lbsNodeId}, ${NO_ZONE})`,
      )
      .where(sql`${table.status} = 'active' and ${table.deletedAt} is null`),
    index('responsibility_rows_participant_idx').on(
      table.tenantId,
      table.projectId,
      table.responsibleParticipantId,
      table.status,
    ),
    index('responsibility_rows_list_idx').on(
      table.tenantId,
      table.projectId,
      table.createdAt,
      table.id,
    ),
    foreignKey({
      name: 'responsibility_rows_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    foreignKey({
      name: 'responsibility_rows_trade_fk',
      columns: [table.tenantId, table.tradeId],
      foreignColumns: [trades.tenantId, trades.id],
    }),
    foreignKey({
      name: 'responsibility_rows_wbs_fk',
      columns: [table.tenantId, table.projectId, table.wbsNodeId],
      foreignColumns: [wbsNodes.tenantId, wbsNodes.projectId, wbsNodes.id],
    }),
    foreignKey({
      name: 'responsibility_rows_lbs_fk',
      columns: [table.tenantId, table.projectId, table.lbsNodeId],
      foreignColumns: [locationNodes.tenantId, locationNodes.projectId, locationNodes.id],
    }),
    foreignKey({
      name: 'responsibility_rows_participant_fk',
      columns: [table.tenantId, table.projectId, table.responsibleParticipantId],
      foreignColumns: [participants.tenantId, participants.projectId, participants.id],
    }),
    ...actorForeignKeys(table, 'responsibility_rows'),
    check('responsibility_rows_kind_valid', inList(table.kind, RESPONSIBILITY_KINDS)),
    check('responsibility_rows_status_valid', inList(table.status, RESPONSIBILITY_STATUSES)),
    check(
      'responsibility_rows_one_scope',
      sql`num_nonnulls(${table.tradeId}, ${table.wbsNodeId}) = 1`,
    ),
    check('responsibility_rows_note_length', sql`char_length(${table.note}) <= 280`),
    check(
      'responsibility_rows_retired_reason',
      sql`${table.retiredReason} is null or (${table.status} = 'retired' and char_length(${table.retiredReason}) <= 280)`,
    ),
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: scoped(table),
      withCheck: scoped(table),
    }),
  ],
).enableRLS();
