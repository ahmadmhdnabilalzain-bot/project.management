/**
 * When each chat chain was last verified, and what was found (ADR-0020 D2). A chain is a
 * conversation or a record thread. Holds ids and numbers, never a word.
 */
import { sql } from 'drizzle-orm';
import { bigint, check, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { tenantIdColumn, tenantPolicy } from './common.js';

export const chatChainChecks = pgTable(
  'chat_chain_check',
  {
    tenantId: tenantIdColumn(),
    chainId: uuid('chain_id').notNull(),
    chainKind: text('chain_kind').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true, precision: 3 }).notNull(),
    /** How many entries were walked, up to the first fault. */
    entries: bigint('entries', { mode: 'number' }).notNull(),
    /** `null` while the chain verifies. */
    fault: text('fault'),
    faultChainNo: bigint('fault_chain_no', { mode: 'number' }),
    faultMessageId: uuid('fault_message_id'),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.chainId], name: 'chat_chain_check_pk' }),
    check(
      'chat_chain_check_kind',
      sql`${t.chainKind} in ('conversation', 'thread_shared', 'thread_internal')`,
    ),
    check(
      'chat_chain_check_fault',
      sql`${t.fault} in ('gap', 'body', 'chain', 'head', 'order', 'state', 'message', 'key')`,
    ),
    tenantPolicy(t),
  ],
).enableRLS();
