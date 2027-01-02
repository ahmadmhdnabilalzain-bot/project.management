/** The row policies every table of class MBR shares. */
import { sql, type SQL } from 'drizzle-orm';
import { type AnyPgColumn, pgPolicy, pgRole } from 'drizzle-orm/pg-core';
import { currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';

export const pmApp = pgRole('pm_app').existing();
/** NOLOGIN owner of the chat definer functions (RULINGS section 3). */
export const pmChat = pgRole('pm_chat').existing();

interface Scoped {
  readonly tenantId: AnyPgColumn;
  readonly projectId: AnyPgColumn;
}

const inScope = (table: Scoped): SQL =>
  sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId}`;

export const tenantProjectScope = (table: Scoped) =>
  pgPolicy('tenant_project_scope', {
    as: 'permissive',
    for: 'all',
    to: pmApp,
    using: inScope(table),
    withCheck: inScope(table),
  });

export const definerRead = (name: string, table: Scoped) =>
  pgPolicy(name, { as: 'permissive', for: 'select', to: pmChat, using: inScope(table) });

/** pm_chat closes a channel its last person left; the grant narrows this to state and updated_at. */
export const definerClose = (name: string, table: Scoped) =>
  pgPolicy(name, {
    as: 'permissive',
    for: 'update',
    to: pmChat,
    using: inScope(table),
    withCheck: inScope(table),
  });

/** pm_chat keeps the history windows, which no runtime role writes. */
export const definerWrite = (name: string, table: Scoped, command: 'insert' | 'update') =>
  pgPolicy(name, {
    as: 'permissive',
    for: command,
    to: pmChat,
    ...(command === 'insert' ? {} : { using: inScope(table) }),
    withCheck: inScope(table),
  });

/** One restrictive policy per command, all TO pm_app so that they never bind pm_chat. */
export const membershipPolicies = (member: SQL, insert: SQL) => [
  pgPolicy('mbr_membership', { as: 'restrictive', for: 'select', to: pmApp, using: member }),
  pgPolicy('mbr_membership_insert', {
    as: 'restrictive',
    for: 'insert',
    to: pmApp,
    withCheck: insert,
  }),
  pgPolicy('mbr_membership_update', {
    as: 'restrictive',
    for: 'update',
    to: pmApp,
    using: member,
    withCheck: member,
  }),
  pgPolicy('mbr_membership_delete', { as: 'restrictive', for: 'delete', to: pmApp, using: member }),
];

/** Narrows a member's reading to what was written while their company was there. */
export const historyWindow = (shown: SQL) =>
  pgPolicy('chat_history', { as: 'restrictive', for: 'select', to: pmApp, using: shown });
