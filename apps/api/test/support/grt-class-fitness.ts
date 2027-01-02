import { GRT_WRITE_POLICY_NAMES } from '../../src/platform/grants/grant-roles.js';
import type { TableClassViolation } from './table-class-fitness.js';

/**
 * The GRT part of the table-class fitness rules (see `table-class-fitness.ts`): the declaration
 * that `grt_declare_table` makes, and a restrictive policy that is the real class policy.
 */
export interface GrtPolicyRow {
  readonly policyname: string;
  readonly roles: string[];
  readonly permissive: string;
  readonly cmd: string;
  readonly qual: string | null;
  readonly with_check: string | null;
}

const GRT_DEFINER_ROLE = 'pm_grant_definer';
const GRT_DEFINER_POLICY = 'grt_definer_scope';
const GRT_TRIGGER = 'grt_originator_required';

/** Every table carrying the declaration trigger, with its record type; `$1` filters the schemas (null for all). */
export const GRT_DECLARATIONS_SQL = `select n.nspname || '.' || c.relname as qualified_name,
        split_part(encode(t.tgargs, 'escape'), chr(92) || '000', 1) as record_type,
        t.tgdeferrable as deferrable, t.tginitdeferred as initially_deferred,
        substring(pg_get_triggerdef(t.oid) from ' WHEN \\((.*)\\) EXECUTE ') as condition
   from pg_trigger t
   join pg_class c on c.oid = t.tgrelid
   join pg_namespace n on n.oid = c.relnamespace
  where t.tgname = '${GRT_TRIGGER}' and not t.tgisinternal
    and ($1::text[] is null or n.nspname = any ($1::text[]))`;

export interface GrtDeclarationRow {
  qualified_name: string;
  record_type: string;
  deferrable: boolean;
  initially_deferred: boolean;
  /** The trigger's WHEN, or null when every new row needs an originator. */
  condition: string | null;
}

/**
 * The tables whose new rows may lack an originator, with the exact condition under which one is
 * still required. Adding or widening one is a reviewed decision: a row without an originator has
 * no grant, so nobody reads it. No running role may insert into such a table.
 */
export const ORIGINATOR_EXCEPTIONS: Readonly<
  Record<string, { readonly condition: string; readonly reason: string }>
> = {
  'public.attendance_event': {
    condition: '((new.holder_org_id IS NOT NULL) OR (new.acting_org_id IS NOT NULL))',
    reason:
      'Attendance is evidence for pay, so an event of nobody at a gate that nobody acts for is stored and read by no one (M10-2a).',
  },
};

/**
 * The fragments a real GRT predicate renders with. Each one is a condition a trivial predicate
 * (`true`, a tenant-only test, a grant check for the wrong party) lacks. The behaviour tests prove
 * the semantics; this rule stops a policy that only looks like the class policy from passing.
 */
function trivialGrtPredicateProblems(
  clause: 'USING' | 'WITH CHECK',
  expression: string | null,
  recordType: string | undefined,
): string[] {
  const expected: [string, RegExp][] = [
    ['the tenant (app.tenant_id)', /app\.tenant_id/],
    ['the project (app.project_id)', /app\.project_id/],
  ];
  if (clause === 'USING') {
    expected.push(
      ['a read of record_party_grant', /record_party_grant/],
      ['the caller organisation (app.party_org_id)', /app\.party_org_id/],
      ['the grantee column (org_id)', /\borg_id\b/],
      ['the record id (record_id)', /\brecord_id\b/],
    );
    if (recordType !== undefined) {
      expected.push([
        `the record type '${recordType}'`,
        new RegExp(`record_type\\s*=\\s*'${recordType}'::text`),
      ]);
    }
  }
  const text = expression ?? '';
  return expected
    .filter(([, pattern]) => !pattern.test(text))
    .map(([label]) => `${clause} lacks ${label}`);
}

export function isGrtDefinerPolicy(policy: GrtPolicyRow): boolean {
  return (
    policy.policyname === GRT_DEFINER_POLICY &&
    policy.permissive === 'PERMISSIVE' &&
    policy.cmd === 'SELECT' &&
    policy.roles.length === 1 &&
    policy.roles[0] === GRT_DEFINER_ROLE
  );
}

/** Every table declared as a part of a record, with the parent's record type and the column; `$1` filters the schemas. */
export const GRT_CHILD_DECLARATIONS_SQL = `select n.nspname || '.' || c.relname as qualified_name,
        split_part(encode(t.tgargs, 'escape'), chr(92) || '000', 1) as parent_type,
        split_part(encode(t.tgargs, 'escape'), chr(92) || '000', 2) as parent_column
   from pg_trigger t
   join pg_class c on c.oid = t.tgrelid
   join pg_namespace n on n.oid = c.relnamespace
  where t.tgname = 'grt_child_of' and not t.tgisinternal
    and ($1::text[] is null or n.nspname = any ($1::text[]))`;

export interface GrtChildDeclarationRow {
  qualified_name: string;
  parent_type: string;
  parent_column: string;
}

/** A part's predicate, read and write, must ask for a grant on its parent. */
function childPredicateProblems(
  clause: 'USING' | 'WITH CHECK',
  expression: string | null,
  table: string,
  child: GrtChildDeclarationRow,
): string[] {
  const name = table.slice(table.indexOf('.') + 1);
  const problems = trivialGrtPredicateProblems('USING', expression, child.parent_type).map(
    (problem) => problem.replace(/^USING/, clause),
  );
  const link = new RegExp(`record_id = ${name}\\.${child.parent_column}\\b`);
  return link.test(expression ?? '')
    ? problems
    : [...problems, `${clause} does not tie the grant to ${child.parent_column}`];
}

/** The triggers that keep a record's or a part's identity and parent; `$1` filters the schemas. */
export const GRT_GUARD_TRIGGERS_SQL = `select n.nspname || '.' || c.relname as qualified_name,
        t.tgname as name, t.tgenabled::text as enabled,
        t.tgtype::int as type, t.tgattr::text as columns, t.tgqual is not null as conditional,
        pn.nspname || '.' || p.proname as function_name
   from pg_trigger t
   join pg_class c on c.oid = t.tgrelid
   join pg_namespace n on n.oid = c.relnamespace
   join pg_proc p on p.oid = t.tgfoid
   join pg_namespace pn on pn.oid = p.pronamespace
  where t.tgname in ('grt_identity_immutable', 'grt_child_of', 'grt_record_parent')
    and not t.tgisinternal
    and ($1::text[] is null or n.nspname = any ($1::text[]))`;

export interface GrtGuardTriggerRow {
  qualified_name: string;
  name: string;
  enabled: string;
  /** pg_trigger.tgtype: the bits for row, timing and events. */
  type: number;
  /** pg_trigger.tgattr: the columns of `UPDATE OF`; empty for any update. */
  columns: string;
  /** Whether the trigger has a `WHEN` clause. */
  conditional: boolean;
  function_name: string;
}

const GUARD_FUNCTIONS: Readonly<Record<string, string>> = {
  grt_identity_immutable: 'pm_grants.grt_forbid_identity_change',
  grt_child_of: 'pm_grants.grt_forbid_parent_change',
  grt_record_parent: 'pm_grants.grt_forbid_parent_change',
};

/** ROW (1) + BEFORE (2) + UPDATE (16): every changed row, before it is written, and nothing else. */
const BEFORE_EACH_ROW_UPDATE = 19;

/** `O` fires in normal sessions, `A` always; `D` and `R` do not guard the application. */
const FIRING = new Set(['O', 'A']);

/** Why an existing guard trigger does not guard; empty when it does. */
function guardTriggerFaults(row: GrtGuardTriggerRow): string[] {
  const faults: readonly (readonly [boolean, string])[] = [
    [!FIRING.has(row.enabled), 'is disabled'],
    [row.function_name !== GUARD_FUNCTIONS[row.name], 'calls another function'],
    [row.type !== BEFORE_EACH_ROW_UPDATE, 'is not BEFORE UPDATE FOR EACH ROW'],
    [row.columns !== '', 'fires for named columns only'],
    [row.conditional, 'has a WHEN condition'],
  ];
  return faults.filter(([broken]) => broken).map(([, fault]) => fault);
}

/**
 * Every declared record and part has its identity trigger, and each guard trigger that exists is
 * enabled, calls its own function and fires on every update of every row. (A missing declaration trigger shows as an unguarded table,
 * a missing `grt_record_parent` as a definer column grant nobody declared.)
 */
export function guardTriggerViolations(
  declaredTables: Iterable<string>,
  triggers: readonly GrtGuardTriggerRow[],
): TableClassViolation[] {
  const invalid = (table: string, detail: string): TableClassViolation => ({
    rule: 'grt-guard-trigger-invalid',
    table,
    detail,
  });
  const missing = [...declaredTables]
    .filter(
      (table) =>
        !triggers.some(
          (row) => row.qualified_name === table && row.name === 'grt_identity_immutable',
        ),
    )
    .map((table) => invalid(table, 'has no grt_identity_immutable trigger'));
  const wrong = triggers.flatMap((row) =>
    guardTriggerFaults(row).map((fault) => invalid(row.qualified_name, `${row.name} ${fault}`)),
  );
  return [...missing, ...wrong];
}

/**
 * GRT satellite tables: their rows are not records of their own. Each row names the record it
 * belongs to (`record_type`, `record_id`) and is visible to whoever holds a grant on that record,
 * so it has no originator, no declaration and no definer policy. Adding one is a reviewed decision.
 */
export const GRT_SATELLITE_TABLES: ReadonlySet<string> = new Set([
  'public.grt_workflow_instance',
  'public.grt_workflow_step',
  'public.grt_workflow_decision',
  'public.grt_workflow_timer',
  'public.grt_signature_challenge',
  'public.grt_signed_subject',
  'public.grt_signature_event',
  'public.grt_signature_supersession',
  'public.grt_signature_revocation_request',
  'public.grt_signature_revocation',
  // Files of a grant-protected record (RULINGS section 6). Its definer policy serves one
  // function that returns a status for a storage key, for the orphan sweep.
  'public.grt_attachments',
  // The job that makes a file's canonical copy: matched on the parent record like the file.
  'public.grt_document_jobs',
  // The text read from a file, and the job that reads it: matched on the parent record.
  'public.grt_text_jobs',
  'public.grt_ocr_jobs',
  'public.grt_document_pages',
  'public.grt_conversion_jobs',
  // The jobs that make documents for a record, and the data each is made from.
  'public.grt_document_render_jobs',
  'public.grt_document_render_snapshots',
  'public.agenda_items',
  'public.meeting_attendees',
  'public.meeting_series_invitees',
]);

/** A satellite predicate must tie the caller's grant to the row's own record. */
function satellitePredicateProblems(
  table: string,
  clause: 'USING' | 'WITH CHECK',
  expression: string | null,
): string[] {
  const name = table.slice(table.indexOf('.') + 1);
  const expected: [string, RegExp][] = [
    ['a read of record_party_grant', /record_party_grant/],
    ['the caller organisation (app.party_org_id)', /app\.party_org_id/],
    ['the grantee column (org_id)', /\bg\.org_id = /],
    ...['tenant_id', 'record_type', 'record_id'].map((column): [string, RegExp] => [
      `the row's own ${column}`,
      new RegExp(`\\bg\\.${column} = ${name}\\.${column}\\b`),
    ]),
  ];
  const text = expression ?? '';
  return expected
    .filter(([, pattern]) => !pattern.test(text))
    .map(([label]) => `${clause} lacks ${label}`);
}

function trivialPolicy(table: string, problem: string): TableClassViolation {
  return {
    table,
    rule: 'class-restrictive-policy-trivial',
    detail: `"grt_record_grant" is not the class policy: ${problem}`,
  };
}

/** Each of the three restrictive write policies must exist and ask `grt_caller_may_write()`. */
function writePolicyProblems(
  table: string,
  onTable: readonly GrtPolicyRow[],
): TableClassViolation[] {
  return Object.entries(GRT_WRITE_POLICY_NAMES)
    .filter(([command, name]) => {
      const policy = onTable.find(
        (row) => row.policyname === name && row.permissive === 'RESTRICTIVE',
      );
      const check = command === 'delete' ? policy?.qual : policy?.with_check;
      return !(check ?? '').includes('grt_caller_may_write()');
    })
    .map(([, name]) => ({
      table,
      rule: 'grt-write-policy-missing' as const,
      detail: `class GRT needs the restrictive policy "${name}" (grtWritePolicies)`,
    }));
}

export function grtViolations(
  table: string,
  onTable: readonly GrtPolicyRow[],
  declaration: GrtDeclarationRow | undefined,
  child?: GrtChildDeclarationRow,
): TableClassViolation[] {
  const restrictive = onTable.find(
    (policy) => policy.policyname === 'grt_record_grant' && policy.permissive === 'RESTRICTIVE',
  );
  const unguarded = writePolicyProblems(table, onTable);
  if (GRT_SATELLITE_TABLES.has(table)) {
    if (restrictive === undefined) return unguarded; // class-restrictive-policy-missing is reported
    const trivial = [
      ...satellitePredicateProblems(table, 'USING', restrictive.qual),
      ...satellitePredicateProblems(table, 'WITH CHECK', restrictive.with_check),
    ].map((problem) => trivialPolicy(table, problem));
    return [...unguarded, ...trivial];
  }
  const found: TableClassViolation[] = [...unguarded];
  if (child !== undefined && declaration === undefined) {
    if (restrictive === undefined) return found; // class-restrictive-policy-missing is reported
    const trivial = [
      ...childPredicateProblems('USING', restrictive.qual, table, child),
      ...childPredicateProblems('WITH CHECK', restrictive.with_check, table, child),
    ].map((problem) => trivialPolicy(table, problem));
    return [...found, ...trivial];
  }
  if (declaration === undefined) {
    found.push({
      table,
      rule: 'grt-table-not-declared',
      detail: `class GRT needs the ${GRT_TRIGGER} trigger from grt_declare_table (it registers the record type for the grant functions)`,
    });
  } else if (!declaration.deferrable || !declaration.initially_deferred) {
    found.push({
      table,
      rule: 'grt-table-not-declared',
      detail: `the ${GRT_TRIGGER} trigger must be DEFERRABLE INITIALLY DEFERRED: the originator grant is written after the insert`,
    });
  }
  if (
    declaration !== undefined &&
    declaration.condition !== null &&
    declaration.condition !== ORIGINATOR_EXCEPTIONS[table]?.condition
  ) {
    found.push({
      table,
      rule: 'grt-table-not-declared',
      detail: `the ${GRT_TRIGGER} trigger has a condition that is not a reviewed exception: ${declaration.condition}`,
    });
  }
  if (!onTable.some(isGrtDefinerPolicy)) {
    found.push({
      table,
      rule: 'grt-table-not-declared',
      detail: `class GRT needs the PERMISSIVE ${GRT_DEFINER_POLICY} policy FOR SELECT TO ${GRT_DEFINER_ROLE}, so the grant functions can see the record`,
    });
  }
  if (restrictive !== undefined) {
    const problems = [
      ...trivialGrtPredicateProblems('USING', restrictive.qual, declaration?.record_type),
      ...trivialGrtPredicateProblems('WITH CHECK', restrictive.with_check, undefined),
    ];
    found.push(...problems.map((problem) => trivialPolicy(table, problem)));
  }
  return found;
}
