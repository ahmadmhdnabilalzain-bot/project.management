import type { TableClass } from '../../src/platform/database/table-classes.js';
import { CLASS_RESTRICTIVE_POLICY, ORGANISATION_SCOPED_TABLES } from './reviewed-table-classes.js';
import type { TableClassViolation } from './table-class-fitness.js';

/** The class rules for PRV tables that have no project line (`ORGANISATION_SCOPED_TABLES`). */

const CANONICAL_HOLDER_PREDICATE =
  "(owner_org_id = (NULLIF(current_setting('app.party_org_id'::text, true), ''::text))::uuid)";

interface HolderPolicyRow {
  policyname: string;
  roles: string[];
  cmd: string;
  qual: string | null;
  with_check: string | null;
}

/**
 * The reviewed list. A probe that brings its own registry is held to the entries it registers;
 * the real schema is held to all of them.
 */
export function reviewedOrganisationScoped(options: {
  tableClasses?: Readonly<Record<string, TableClass>>;
}): Readonly<Record<string, string>> {
  const { tableClasses } = options;
  if (tableClasses === undefined) return ORGANISATION_SCOPED_TABLES;
  return Object.fromEntries(
    Object.entries(ORGANISATION_SCOPED_TABLES).filter(([table]) => table in tableClasses),
  );
}

/** A listed table must be registered, and as PRV. */
export function unmatchedOrganisationScoped(
  listed: Readonly<Record<string, string>>,
  tableClasses: Readonly<Record<string, TableClass>>,
): TableClassViolation[] {
  return Object.keys(listed)
    .filter((table) => tableClasses[table] !== 'PRV')
    .map((table) => ({
      table,
      rule: 'organisation-scoped-invalid',
      detail: `listed as organisation-scoped but registered as ${tableClasses[table] ?? 'nothing'}, not PRV`,
    }));
}

/** What an organisation-scoped PRV table must be on top of the common class rules. */
export function organisationScopedViolations(
  table: string,
  columns: readonly { column_name: string }[],
  policies: readonly HolderPolicyRow[],
  runtimeRole: string,
): TableClassViolation[] {
  const invalid = (detail: string): TableClassViolation => ({
    table,
    rule: 'organisation-scoped-invalid',
    detail,
  });
  const names = new Set(columns.map((column) => column.column_name));
  const found: TableClassViolation[] = [];
  for (const needed of ['tenant_id', 'owner_org_id']) {
    if (!names.has(needed)) found.push(invalid(`needs column ${needed}`));
  }
  if (names.has('project_id')) {
    found.push(invalid('has project_id, so it takes the project line: remove it from the list'));
  }
  const holder = policies.find((policy) => policy.policyname === CLASS_RESTRICTIVE_POLICY['PRV']);
  if (
    holder?.cmd !== 'ALL' ||
    holder.roles.join() !== runtimeRole ||
    holder.qual !== CANONICAL_HOLDER_PREDICATE ||
    holder.with_check !== CANONICAL_HOLDER_PREDICATE
  ) {
    found.push(
      invalid(
        `prv_owner_org must be FOR ALL, TO ${runtimeRole} and exactly owner_org_id = app.party_org_id`,
      ),
    );
  }
  return found;
}
