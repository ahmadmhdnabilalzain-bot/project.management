/**
 * The closed vocabulary of record-level party grants (ADR-0005 Amendment 2, section 4).
 *
 * `originator` creates and controls the grants of a record, `addressee` is the party the record is
 * sent to, `reviewer` reviews it and `copy` only reads it. The role names which part the party
 * plays. What the party may do with the record is decided by the policy service, not by the grant.
 */
export const GRANT_ROLES = ['originator', 'addressee', 'reviewer', 'copy'] as const;
export type GrantRole = (typeof GRANT_ROLES)[number];

/**
 * A record type: lowercase snake_case, at most 63 characters. It names a GRT table through the
 * declaration `grt_declare_table` makes, and is never mapped to a table from request input.
 */
export const GRT_RECORD_TYPE_PATTERN = /^[a-z][a-z0-9_]{0,62}$/;

/**
 * Party types whose organisations have users, so a grant to them can be read (L-061, leader ruling
 * section 14). `pm_grants.is_login_party_type` (the P-GRT migration) is the database twin: it decides.
 */
export const LOGIN_PARTY_TYPES = ['developer', 'consultant', 'contractor'] as const;
/** Named on records only, never granted: the main contractor acts for them. */
export const RECORD_ONLY_PARTY_TYPES = ['subcontractor', 'supplier'] as const;

/** Database roles of the grants slice. The role SQL is in `infra/docker/postgres/init/02-grants.sql`. */
export const GRANT_DEFINER_ROLE = 'pm_grant_definer';
export const APP_ROLE = 'pm_app';

/** Names the fitness rules and the declaration function share. Changing one changes the contract. */
export const GRT_POLICY_NAMES = {
  scope: 'tenant_project_scope',
  restrictive: 'grt_record_grant',
  definer: 'grt_definer_scope',
} as const;
export const GRT_TRIGGER_NAME = 'grt_originator_required';
