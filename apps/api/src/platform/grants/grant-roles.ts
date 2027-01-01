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

/** Database roles of the grants slice. The role SQL is in `infra/docker/postgres/init/02-grants.sql`. */
export const GRANT_DEFINER_ROLE = 'pm_grant_definer';
export const APP_ROLE = 'pm_app';

/** Names the fitness rules and the declaration function share. Changing one changes the contract. */
export const GRT_POLICY_NAMES = {
  scope: 'tenant_project_scope',
  restrictive: 'grt_record_grant',
  definer: 'grt_definer_scope',
} as const;

/** The restrictive write policies of every GRT table: a party that only reads cannot write. */
export const GRT_WRITE_POLICY_NAMES = {
  insert: 'grt_writer_insert',
  update: 'grt_writer_update',
  delete: 'grt_writer_delete',
} as const;

/** The restrictive policies that keep a `copy` grant read only, on the tables that carry them. */
export const COPY_READS_ONLY_POLICY_NAMES = {
  insert: 'grt_copy_insert',
  update: 'grt_copy_update',
  delete: 'grt_copy_delete',
} as const;

/**
 * The jobs that write GRT rows for the system, not for a person, and so pass the write check
 * whatever the status of the party whose scope they run in. Adding a name is a review decision.
 */
export const SYSTEM_WRITERS = [
  'workflow_timer',
  // Lets the guard of grt_attachments accept a generated file; it passes no party check.
  'file_generator',
  // The removal of a company closing what that company left in its own internal check. The database
  // honours it only while the company in scope is suspended.
  'participant_removal',
] as const;
export type SystemWriter = (typeof SYSTEM_WRITERS)[number];
export const GRT_TRIGGER_NAME = 'grt_originator_required';

/**
 * The approval steps whose decision a company holding `copy` does not read: the originator's own
 * check before the record leaves it. The module that names its internal steps holds the same list.
 */
export const COPY_HIDDEN_STEP_KEYS = ['contractorCheck'] as const;
