/**
 * The assistant's conversations (design `docs/design/project-assistant.md` §2.3). Class PRV,
 * narrowed to one person: nobody else reads them, not a colleague on the same seat, not an
 * administrator.
 * `pm_assistant_purge` owns the one function that removes what has outlived the retention.
 */
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { ASSISTANT_LIMITS, ASSISTANT_TURN_STATUSES } from '@pm/contracts';
import { inList, tenantIdColumn } from './common.js';
import {
  currentParticipantId,
  currentPartyOrgId,
  currentPrincipalKeys,
  currentProjectId,
} from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { projects } from './projects.js';

export const assistantPurgeRole = pgRole('pm_assistant_purge').existing();

const ownerColumns = () => ({
  tenantId: tenantIdColumn(),
  projectId: uuid('project_id').notNull(),
  ownerOrgId: uuid('owner_org_id').notNull(),
  ownerParticipantId: uuid('owner_participant_id').notNull(),
  /** The person: a participant is a company's seat, which colleagues share. */
  ownerUserId: uuid('owner_user_id').notNull(),
});

type OwnerColumns = Record<
  'tenantId' | 'projectId' | 'ownerOrgId' | 'ownerParticipantId' | 'ownerUserId',
  unknown
>;

/** The project, then the company, its seat, and the person on it. */
function privatePolicies(table: OwnerColumns) {
  const scope = sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;
  const company = sql`${table.ownerOrgId} = ${currentPartyOrgId}`;
  const seat = sql`${table.ownerParticipantId} = ${currentParticipantId}`;
  const person = sql`'user:' || ${table.ownerUserId} = any(${currentPrincipalKeys})`;
  const restrict = (name: string, rule: typeof company) =>
    pgPolicy(name, {
      as: 'restrictive',
      for: 'all',
      to: 'pm_app',
      using: rule,
      withCheck: rule,
    });
  return [
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: scope,
      withCheck: scope,
    }),
    restrict('prv_owner_org', company),
    restrict('assistant_owner_participant', seat),
    restrict('assistant_owner_person', person),
  ];
}

/**
 * The purge reads and deletes conversations of the transaction's tenant, whoever they belong to.
 * Turns go with their conversation through the foreign key, which row security does not hide from.
 */
function purgePolicies(table: Pick<OwnerColumns, 'tenantId'>) {
  const ofTenant = sql`${table.tenantId} = ${currentTenantId}`;
  return [
    pgPolicy('purge_read', { for: 'select', to: assistantPurgeRole, using: ofTenant }),
    pgPolicy('purge_delete', { for: 'delete', to: assistantPurgeRole, using: ofTenant }),
  ];
}

/** A stored state only: the question was refused before it was asked, and no client sees it. */
export const REFUSED_TURN = 'refused';

export const assistantConversations = pgTable(
  'assistant_conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...ownerColumns(),
    title: text('title').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastTurnAt: timestamp('last_turn_at', { withTimezone: true }).notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
  },
  (table) => [
    unique('assistant_conversations_scope_uq').on(table.tenantId, table.projectId, table.id),
    foreignKey({
      name: 'assistant_conversations_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }),
    index('assistant_conversations_owner_idx').on(
      table.tenantId,
      table.projectId,
      table.ownerUserId,
      table.lastTurnAt,
    ),
    index('assistant_conversations_age_idx').on(table.tenantId, table.lastTurnAt),
    check(
      'assistant_conversations_title_length',
      sql`char_length(${table.title}) between 1 and ${sql.raw(String(ASSISTANT_LIMITS.conversationTitleCharacters))}`,
    ),
    ...privatePolicies(table),
    ...purgePolicies(table),
  ],
).enableRLS();

export const assistantTurns = pgTable(
  'assistant_turns',
  {
    id: uuid('id').primaryKey(),
    ...ownerColumns(),
    conversationId: uuid('conversation_id').notNull(),
    seq: integer('seq').notNull(),
    /** The client's `Idempotency-Key`: the same question sent twice is asked once. */
    requestKey: text('request_key').notNull(),
    question: text('question').notNull(),
    status: text('status').notNull().default('running'),
    unavailableReason: text('unavailable_reason'),
    /** The answer the user saw, as our code composed it. */
    answer: jsonb('answer'),
    toolCalls: integer('tool_calls').notNull().default(0),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    costMicroUsd: integer('cost_micro_usd').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    feedback: text('feedback'),
    feedbackReason: text('feedback_reason'),
  },
  (table) => [
    foreignKey({
      name: 'assistant_turns_conversation_fk',
      columns: [table.tenantId, table.projectId, table.conversationId],
      foreignColumns: [
        assistantConversations.tenantId,
        assistantConversations.projectId,
        assistantConversations.id,
      ],
    }).onDelete('cascade'),
    unique('assistant_turns_seq_uq').on(table.tenantId, table.conversationId, table.seq),
    uniqueIndex('assistant_turns_request_uq')
      .on(table.tenantId, table.ownerUserId, table.requestKey)
      .where(sql`${table.status} <> ${sql.raw(`'${REFUSED_TURN}'`)}`),
    // As wide as the clearing of stale turns can see, which row security limits to the seat: a
    // wider index would let a turn left on another project block the person for good.
    uniqueIndex('assistant_turns_one_running_uq')
      .on(table.tenantId, table.projectId, table.ownerParticipantId, table.ownerUserId)
      .where(sql`${table.status} = 'running'`),
    index('assistant_turns_rate_idx').on(table.tenantId, table.ownerUserId, table.createdAt),
    check(
      'assistant_turns_status_valid',
      inList(table.status, [...ASSISTANT_TURN_STATUSES, REFUSED_TURN]),
    ),
    check(
      'assistant_turns_question_length',
      sql`char_length(${table.question}) between 1 and ${sql.raw(String(ASSISTANT_LIMITS.questionLength))}`,
    ),
    check(
      'assistant_turns_answer_when_done',
      sql`(${table.status} = 'done') = (${table.answer} is not null)`,
    ),
    ...privatePolicies(table),
  ],
).enableRLS();
