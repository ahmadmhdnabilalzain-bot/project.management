import type pg from 'pg';

/**
 * Fitness rules for the dedicated role of the record-grant functions (leader ruling section 3):
 * NOLOGIN and NOBYPASSRLS, owns no table, and holds exactly the reviewed table privileges, so
 * row-level security and every WITH CHECK bind it. The functions themselves are covered by the
 * one definer registry and its rules (`isolation/definer-registry.ts`, `isolation/definer-rules.ts`).
 */
export type GrantFitnessRule =
  'definer-role-unsafe' | 'definer-role-owns-table' | 'definer-role-privileges-wrong';

export interface GrantFitnessViolation {
  readonly subject: string;
  readonly rule: GrantFitnessRule;
  readonly detail: string;
}

/**
 * The table privileges `pm_grant_definer` holds, and nothing else: "table" -> privilege types,
 * column-level SELECT shown as `SELECT(column)`. A GRT table's `SELECT(id, tenant_id, project_id)`
 * is granted by `grt_declare_table`, so every declared GRT table adds one entry.
 */
export const GRANT_DEFINER_PRIVILEGES: Readonly<Record<string, readonly string[]>> = {
  'public.record_party_grant': ['DELETE', 'INSERT', 'SELECT'],
  'public.grt_workflow_decision': [
    'SELECT(actor_organisation_id)',
    'SELECT(project_id)',
    'SELECT(step_id)',
    'SELECT(tenant_id)',
  ],
  'public.grt_workflow_instance': [
    'SELECT(cycle)',
    'SELECT(id)',
    'SELECT(project_id)',
    'SELECT(status)',
    'SELECT(tenant_id)',
  ],
  'public.grt_workflow_step': [
    'SELECT(candidates)',
    'SELECT(cycle)',
    'SELECT(id)',
    'SELECT(instance_id)',
    'SELECT(project_id)',
    'SELECT(record_id)',
    'SELECT(record_type)',
    'SELECT(stage_index)',
    'SELECT(status)',
    'SELECT(tenant_id)',
  ],
  // For `pm_grants.attachment_status_of_key` only (the orphan sweep).
  'public.grt_attachments': [
    'SELECT(project_id)',
    'SELECT(status)',
    'SELECT(storage_key)',
    'SELECT(tenant_id)',
  ],
  'public.participants': [
    'SELECT(deleted_at)',
    'SELECT(organisation_id)',
    'SELECT(access_mode)',
    'SELECT(id)',
    'SELECT(project_id)',
    'SELECT(status)',
    'SELECT(tenant_id)',
    // For `pm_grants.record_attendance_event`: a developer or consultant is never an addressee.
    'SELECT(party_type)',
    'SELECT(party_class)',
  ],
  // The rest are for `pm_grants.record_attendance_event` and the grant guard. No person column.
  'public.attendance_event': [
    'INSERT',
    'SELECT(id)',
    'SELECT(project_id)',
    'SELECT(tenant_id)',
    'SELECT(device_id)',
    'SELECT(device_seq)',
    'SELECT(holder_org_id)',
    'SELECT(acting_org_id)',
    // For `pm_grants.record_manual_attendance`: a correction names an event of the same worker.
    'SELECT(worker_id)',
    // For `pm_grants.decide_attendance_import`: only the verification of a file's rows.
    'SELECT(unverified_reason)',
    // For `pm_grants.record_manual_attendance`: the open arrival an exit closes.
    'SELECT(employer_org_id)',
    'SELECT(direction)',
    'SELECT(device_time)',
    'SELECT(verification)',
    'SELECT(corrects_event_id)',
    'UPDATE(verification)',
    'UPDATE(unverified_reason)',
  ],
  'public.attendance_event_decision': [
    'SELECT(tenant_id)',
    'SELECT(project_id)',
    'SELECT(event_id)',
    'SELECT(decision)',
  ],
  // For `pm_grants.record_manual_attendance`: the typist is an active member of the holder.
  'public.memberships': [
    'SELECT(tenant_id)',
    'SELECT(user_id)',
    'SELECT(organisation_id)',
    'SELECT(status)',
    'SELECT(deleted_at)',
  ],
  // For `pm_grants.decide_attendance_import`: one pending file of the caller, and its decision.
  'public.attendance_import': [
    'SELECT(tenant_id)',
    'SELECT(project_id)',
    'SELECT(id)',
    'SELECT(device_id)',
    'SELECT(owner_org_id)',
    'SELECT(status)',
    'SELECT(uploaded_by)',
    'UPDATE(status)',
    'UPDATE(cosigned_by)',
    'UPDATE(cosigned_at)',
  ],
  // For `pm_grants.decide_attendance_import`: a refused file gives its record numbers back.
  'public.attendance_import_record': [
    'DELETE',
    'SELECT(tenant_id)',
    'SELECT(project_id)',
    'SELECT(import_id)',
  ],
  'public.attendance_ingest': [
    'SELECT(import_id)',
    'SELECT(tenant_id)',
    'SELECT(project_id)',
    'SELECT(device_id)',
    'SELECT(device_seq)',
    'SELECT(worker_ref)',
    'SELECT(device_time)',
    'SELECT(received_at)',
    'SELECT(direction)',
    'SELECT(verification_method)',
    'SELECT(skew_seconds)',
    'SELECT(skew_flagged)',
    'SELECT(time_after_send)',
    'SELECT(quarantined)',
    'SELECT(list_state)',
    'SELECT(employer_inactive)',
  ],
  'public.attendance_devices': [
    'SELECT(tenant_id)',
    'SELECT(project_id)',
    'SELECT(id)',
    'SELECT(owner_org_id)',
    'SELECT(mode)',
    // Whether a missing list state counts, and who stands in for a record-only owner.
    'SELECT(credential_class)',
    'SELECT(enrolled_by_org_id)',
    // For `pm_grants.decide_attendance_import`: a file is approved only while its gate is active.
    'SELECT(status)',
    // Only to lock the row FOR SHARE: the policy refuses every write.
    'UPDATE(row_version)',
  ],
  'public.worker': ['SELECT(tenant_id)', 'SELECT(id)', 'SELECT(owner_org_id)'],
  'public.project_person': [
    'SELECT(tenant_id)',
    'SELECT(project_id)',
    'SELECT(worker_id)',
    'SELECT(owner_org_id)',
    'SELECT(employer_org_id)',
    'SELECT(from_date)',
    'SELECT(to_date)',
    'SELECT(status)',
  ],
  // `submittal_id`: a revision is a part of its submittal (`grt_declare_record_parent`).
  'public.submittal_revisions': [
    'SELECT(id)',
    'SELECT(project_id)',
    'SELECT(submittal_id)',
    'SELECT(tenant_id)',
  ],
  'public.submittals': ['SELECT(id)', 'SELECT(project_id)', 'SELECT(tenant_id)'],
};

/**
 * The dedicated definer role: NOLOGIN, NOBYPASSRLS, not a superuser, owns no table, and holds exactly the
 * reviewed table privileges (plus a column-level SELECT on each declared GRT table).
 */
export async function findGrantRoleViolations(
  pool: pg.Pool,
  options: {
    role?: string;
    privileges?: Readonly<Record<string, readonly string[]>>;
  } = {},
): Promise<GrantFitnessViolation[]> {
  const role = options.role ?? 'pm_grant_definer';
  const expected = options.privileges ?? GRANT_DEFINER_PRIVILEGES;
  const violations: GrantFitnessViolation[] = [];
  const roleRow = await pool.query<{
    rolcanlogin: boolean;
    rolbypassrls: boolean;
    rolsuper: boolean;
  }>(`select rolcanlogin, rolbypassrls, rolsuper from pg_roles where rolname = $1`, [role]);
  const flags = roleRow.rows[0];
  if (flags === undefined) {
    return [{ subject: role, rule: 'definer-role-unsafe', detail: 'the role does not exist' }];
  }
  if (flags.rolcanlogin || flags.rolbypassrls || flags.rolsuper) {
    violations.push({
      subject: role,
      rule: 'definer-role-unsafe',
      detail: 'must be NOLOGIN, NOBYPASSRLS and not a superuser',
    });
  }
  const owned = await pool.query<{ qualified_name: string }>(
    `select n.nspname || '.' || c.relname as qualified_name
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'p', 'v', 'm') and pg_get_userbyid(c.relowner) = $1`,
    [role],
  );
  for (const row of owned.rows) {
    violations.push({
      subject: role,
      rule: 'definer-role-owns-table',
      detail: `owns ${row.qualified_name}: it must not, so that row-level security binds it`,
    });
  }
  const held = await pool.query<{ qualified_name: string; privilege: string }>(
    `with me as (select oid from pg_roles where rolname = $1)
     select n.nspname || '.' || c.relname as qualified_name, a.privilege_type as privilege
       from pg_class c join pg_namespace n on n.oid = c.relnamespace,
            lateral aclexplode(c.relacl) a
      where c.relkind in ('r', 'p') and a.grantee = (select oid from me)
     union all
     select n.nspname || '.' || c.relname, a.privilege_type || '(' || att.attname || ')'
       from pg_attribute att
       join pg_class c on c.oid = att.attrelid
       join pg_namespace n on n.oid = c.relnamespace,
            lateral aclexplode(att.attacl) a
      where att.attacl is not null and not att.attisdropped and a.grantee = (select oid from me)`,
    [role],
  );
  const actual = new Map<string, Set<string>>();
  for (const row of held.rows) {
    const set = actual.get(row.qualified_name) ?? new Set<string>();
    set.add(row.privilege);
    actual.set(row.qualified_name, set);
  }
  const parents = await pool.query<{ qualified_name: string; parent_column: string }>(
    `select n.nspname || '.' || c.relname as qualified_name,
            split_part(encode(t.tgargs, 'escape'), chr(92) || '000', 2) as parent_column
       from pg_trigger t
       join pg_class c on c.oid = t.tgrelid
       join pg_namespace n on n.oid = c.relnamespace
      where t.tgname = 'grt_record_parent' and not t.tgisinternal`,
  );
  const parentColumns = new Map(
    parents.rows.map((row) => [row.qualified_name, `SELECT(${row.parent_column})`]),
  );
  for (const [table, privileges] of actual) {
    // A declared GRT table: column-level SELECT on exactly id, tenant_id and project_id, and the
    // parent column where the record type is a part of another.
    const parentColumn = parentColumns.get(table);
    const allowed = new Set(
      expected[table] ?? [
        'SELECT(id)',
        'SELECT(project_id)',
        'SELECT(tenant_id)',
        ...(parentColumn === undefined ? [] : [parentColumn]),
      ],
    );
    const extra = [...privileges].filter((privilege) => !allowed.has(privilege));
    const missing =
      expected[table] === undefined ? [] : [...allowed].filter((p) => !privileges.has(p));
    if (extra.length > 0 || missing.length > 0) {
      violations.push({
        subject: role,
        rule: 'definer-role-privileges-wrong',
        detail: `${table}: unexpected [${extra.join(', ')}], missing [${missing.join(', ')}]`,
      });
    }
  }
  return violations;
}
