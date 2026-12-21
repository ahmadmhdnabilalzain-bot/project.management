/** One reviewed SECURITY DEFINER function (RULINGS §3). Adding a row is a security decision. */
export interface DefinerEntry {
  /** `schema.name(argument types)`, for example `public.tenants_for_identity(uuid)`. */
  readonly signature: string;
  readonly owner: string;
  /** Every non-superuser role that may execute it, other than the owner. */
  readonly callers: readonly string[];
  readonly reason: string;
}

export type IsolationRule =
  | 'dangerous-relation-privilege'
  | 'materialised-view-readable'
  | 'view-without-security-invoker'
  | 'foreign-table-granted'
  | 'sequence-privilege'
  | 'allowlisted-table-granted'
  | 'allowlisted-table-missing'
  | 'default-privilege-grant'
  | 'definer-unlisted'
  | 'definer-registry-stale'
  | 'definer-owner-mismatch'
  | 'definer-search-path'
  | 'definer-public-execute'
  | 'definer-callers-mismatch'
  | 'definer-tenant-argument'
  | 'runtime-role-missing'
  | 'runtime-role-privileged'
  | 'runtime-role-owns-object'
  | 'runtime-role-can-create'
  | 'runtime-role-uses-private-schema';

export interface IsolationViolation {
  /** The offending object, schema-qualified where it has a schema. */
  readonly object: string;
  readonly rule: IsolationRule;
  /** What is wrong and how to fix it. */
  readonly detail: string;
}
