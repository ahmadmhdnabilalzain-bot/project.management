import { sql } from 'drizzle-orm';

/**
 * Policy helpers for the request settings `withScope` binds (ADR-0005 Amendments 2 and 4). Each
 * reads the transaction-local setting with `current_setting(name, true)`, which returns NULL when
 * the setting was never set, and `NULLIF(..., '')`, which turns the empty string a pooled
 * connection reports after the transaction ended into NULL. A NULL never equals a column, so a
 * policy built on these helpers matches no row when the scope is missing: they fail closed.
 *
 * Their rendered form is what the fitness rules match, so policies use them unchanged.
 */

/** The project the transaction acts on (`app.project_id`). */
export const currentProjectId = sql`nullif(current_setting('app.project_id', true), '')::uuid`;

/** The organisation the caller acts for (`app.party_org_id`). */
export const currentPartyOrgId = sql`nullif(current_setting('app.party_org_id', true), '')::uuid`;

/** The participant the caller acts as (`app.participant_id`). */
export const currentParticipantId = sql`nullif(current_setting('app.participant_id', true), '')::uuid`;

/** The signed-in user (`app.user_id`). */
export const currentUserId = sql`nullif(current_setting('app.user_id', true), '')::uuid`;

/** The caller's principal keys as a text array (`app.principal_keys`, comma-separated); NULL when unset. */
export const currentPrincipalKeys = sql`string_to_array(nullif(current_setting('app.principal_keys', true), ''), ',')`;
