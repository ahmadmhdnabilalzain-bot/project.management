/**
 * The pre-submission checks (design 02 §2.4.7): the project's settings (class TEN) and what each
 * run found (class GRT, a child of the submittal revision, never changed).
 */
import { PRECHECK_KEYS, PRECHECK_RESULTS, PRECHECK_SEVERITIES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { actorForeignKeys } from '../../../../platform/database/schema/actor-keys.js';
import {
  actorColumns,
  inList,
  tenantIdColumn,
} from '../../../../platform/database/schema/common.js';
import { currentProjectId } from '../../../../platform/database/schema/current-scope.js';
import { currentTenantId } from '../../../../platform/database/schema/current-tenant.js';
import { projects } from '../../../../platform/database/schema/projects.js';
import {
  grtChildPolicies,
  grtCopyReadsOnlyPolicies,
} from '../../../../platform/grants/grt-table.js';
import { SUBMITTAL_REVISION_RECORD_TYPE, submittalRevisions } from '../submittal.schema.js';

export const precheckSettings = pgTable(
  'precheck_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    checkKey: text('check_key', { enum: PRECHECK_KEYS }).notNull(),
    enabled: boolean('enabled').notNull(),
    severity: text('severity', { enum: PRECHECK_SEVERITIES }).notNull(),
    kinds: text('kinds').array().notNull(),
    /** Validated by the contract's schema of the check, on the way in and on the way out. */
    params: jsonb('params').notNull(),
    rowVersion: integer('row_version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ...actorColumns(),
  },
  (table) => {
    const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
    return [
      unique('precheck_settings_check_uq').on(table.tenantId, table.projectId, table.checkKey),
      foreignKey({
        name: 'precheck_settings_project_fk',
        columns: [table.tenantId, table.projectId],
        foreignColumns: [projects.tenantId, projects.id],
      }).onDelete('restrict'),
      ...actorForeignKeys(table, 'precheck_settings'),
      check('precheck_settings_key_valid', inList(table.checkKey, PRECHECK_KEYS)),
      check('precheck_settings_severity_valid', inList(table.severity, PRECHECK_SEVERITIES)),
      pgPolicy('tenant_project_scope', {
        for: 'all',
        to: 'pm_app',
        using: scope,
        withCheck: scope,
      }),
    ];
  },
).enableRLS();

export const submittalPrecheckResults = pgTable(
  'submittal_precheck_results',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    submittalRevisionId: uuid('submittal_revision_id').notNull(),
    /** One run over the files of the draft. */
    runId: uuid('run_id').notNull(),
    runKind: text('run_kind', { enum: ['dry_run', 'submit'] }).notNull(),
    /** The upload checked, and what its bytes were. */
    attachmentId: uuid('attachment_id').notNull(),
    fileSha256: text('file_sha256').notNull(),
    checkKey: text('check_key', { enum: PRECHECK_KEYS }).notNull(),
    result: text('result', { enum: PRECHECK_RESULTS }).notNull(),
    severity: text('severity', { enum: PRECHECK_SEVERITIES }).notNull(),
    sheetRef: text('sheet_ref'),
    detailCode: text('detail_code'),
    /** A revision marking or a file name, for the submitter and reviewers. Never in a log. */
    foundValue: text('found_value'),
    expectedValue: text('expected_value'),
    rulesVersion: integer('rules_version').notNull(),
    runBy: uuid('run_by').notNull(),
    runAt: timestamp('run_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'submittal_precheck_results_revision_fk',
      columns: [table.tenantId, table.projectId, table.submittalRevisionId],
      foreignColumns: [
        submittalRevisions.tenantId,
        submittalRevisions.projectId,
        submittalRevisions.id,
      ],
    }),
    index('submittal_precheck_results_revision_idx').on(
      table.tenantId,
      table.submittalRevisionId,
      table.runAt,
    ),
    check('submittal_precheck_results_key_valid', inList(table.checkKey, PRECHECK_KEYS)),
    check('submittal_precheck_results_result_valid', inList(table.result, PRECHECK_RESULTS)),
    check(
      'submittal_precheck_results_values_short',
      sql`coalesce(char_length(${table.foundValue}), 0) <= 64 and coalesce(char_length(${table.expectedValue}), 0) <= 120`,
    ),
    ...grtChildPolicies(
      { ...table, parentId: table.submittalRevisionId },
      SUBMITTAL_REVISION_RECORD_TYPE,
    ),
    ...grtCopyReadsOnlyPolicies(table, {
      type: SUBMITTAL_REVISION_RECORD_TYPE,
      id: table.submittalRevisionId,
    }),
  ],
).enableRLS();
