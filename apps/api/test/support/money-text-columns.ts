import type { Pool } from 'pg';
import { TABLE_CLASSES, type TableClass } from '../../src/platform/database/table-classes.js';

/**
 * Which free-text columns the money guard must cover (conventions section 7.8): every text or
 * JSON column that `pm_app` can write on a WSH, GRT or TND table. Each is declared here, so a new
 * column cannot ship without a decision.
 */
export type TextColumnDeclaration =
  /** Free text: the contract schema or service that runs it through the guard. */
  | { readonly guardedBy: string }
  /** Never typed by a person: say why. */
  | { readonly notFreeText: string };

/** Keyed `table.column`. */
export const TEXT_COLUMN_DECLARATIONS: Readonly<Record<string, TextColumnDeclaration>> = {
  'record_number_counter.scope_key': {
    notFreeText: 'Built by the numbering service from validated codes.',
  },
  'record_number_issue.number': {
    notFreeText: 'Formatted by the numbering service from a guarded pattern and validated codes.',
  },
  'record_number_issue.series': { notFreeText: 'A closed series code, A-Z and digits.' },
  'record_numbering_scheme.pattern': { guardedBy: 'setSchemeRequestSchema.pattern' },
  'record_numbering_scheme.reason': { guardedBy: 'setSchemeRequestSchema.reason' },
  'record_numbering_scheme.sequence_scope': { notFreeText: 'A closed list (CHECK constraint).' },
  'record_numbering_scheme.series': { notFreeText: 'A closed series code, A-Z and digits.' },
  'grt_workflow_timer.kind': { notFreeText: 'One of a closed list, written by the engine.' },
  'grt_workflow_timer.record_type': { notFreeText: 'A record type a module registered in code.' },
  'grt_workflow_timer.status': { notFreeText: 'One of a closed list, written by the engine.' },
  'workflow_timer_attempt.last_error_code': {
    notFreeText: 'One of a closed list, written by the engine.',
  },
  'agenda_items.source': { notFreeText: 'A closed list (CHECK constraint).' },
  'meeting_attendees.attendance': { notFreeText: 'A closed list (CHECK constraint).' },
  'meeting_attendees.record_type': { notFreeText: 'A closed list (CHECK constraint).' },
  'meeting_series.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'meeting_series.type': { notFreeText: 'A closed list (CHECK constraint).' },
  'meeting_series_invitees.record_type': { notFreeText: 'A closed list (CHECK constraint).' },
  'meetings.status': { notFreeText: 'A closed list (CHECK constraint).' },
  'agenda_items.title_en': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field titleEn',
  },
  'agenda_items.title_ar': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field titleAr',
  },
  'meeting_series.title_en': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field titleEn',
  },
  'meeting_series.title_ar': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field titleAr',
  },
  'meeting_series.venue_text': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field venueText',
  },
  'meeting_series.online_link': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field onlineLink',
  },
  'meeting_series.code': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field code',
  },
  'meeting_series.recurrence_rrule': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field recurrenceRrule',
  },
  'meeting_series_invitees.role_label': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field roleLabel',
  },
  'meeting_attendees.role_label': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field roleLabel',
  },
  'meetings.cancel_reason': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field reason',
  },
  'meetings.venue_text': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field venueText',
  },
  'meetings.online_link': {
    guardedBy: 'the meeting request schemas (@pm/contracts), field onlineLink',
  },
  'meeting_series.numbering_prefix': { notFreeText: 'Random counter key made by the server.' },
  'meetings.ref': { notFreeText: 'Built by the numbering service from the series code.' },
  'site_weather_entries.events': {
    notFreeText: 'A closed list the table check enforces.',
  },
  'site_weather_entries.reason': {
    guardedBy: 'putWeatherEntryRequestSchema (@pm/contracts), field reason',
  },
  'site_weather_entries.time_zone': {
    notFreeText: 'A closed list the table check enforces.',
  },
  'site_project_settings.dsr_granularity': {
    notFreeText: 'A closed list the table check enforces.',
  },
  'site_project_settings.time_zone': {
    notFreeText: 'A closed list the table check enforces.',
  },
  'site_project_settings.weather_provider_key': {
    notFreeText: 'A closed list the table check enforces.',
  },
  'site_project_settings.weather_station_id': {
    guardedBy: 'updateSiteSettingsRequestSchema (@pm/contracts), field weatherStationId',
  },
  'weather_observations.events': {
    notFreeText: 'A closed list the table check enforces.',
  },
  'weather_observations.heat_index_formula_version': {
    notFreeText: "Written only from a weather provider's reading; no person types it.",
  },
  'weather_observations.raw_payload_hash': {
    notFreeText: 'A SHA-256 in hex, which the table check enforces.',
  },
  'weather_observations.source': {
    notFreeText: "The adapter's own key.",
  },
  'weather_observations.station_id': {
    notFreeText: "Written only from a weather provider's reading; no person types it.",
  },
  'weather_observations.time_zone': {
    notFreeText: 'A closed list the table check enforces.',
  },
};

/**
 * Columns that existed before this rule and are not yet declared. This list only shrinks: a
 * slice that owns a column declares it and removes it here. Never add to it.
 */
export const UNDECLARED_PENDING: readonly string[] = [
  'attendance_device_credentials.sealing_key_id',
  'attendance_device_credentials.state',
  'attendance_devices.credential_class',
  'attendance_devices.enrol_fingerprint',
  'attendance_devices.kind',
  'attendance_devices.mode',
  'attendance_devices.name',
  'attendance_devices.revoke_reason',
  'attendance_devices.status',
  'attendance_devices.suspend_reason',
  'attendance_ingest.direction',
  'attendance_ingest.list_state',
  'attendance_ingest.verification_method',
  'attendance_ingest.worker_ref',
  'authority_requirements.applicability',
  'authority_requirements.applicability_reason',
  'authority_requirements.applies_when',
  'authority_requirements.authority_key',
  'authority_requirements.decision',
  'authority_requirements.depends_on_keys',
  'authority_requirements.evidence_kind',
  'authority_requirements.gate_key',
  'authority_requirements.kind',
  'authority_requirements.obtained_by_party_type',
  'authority_requirements.obtained_by_reason',
  'authority_requirements.origin',
  'authority_requirements.pack_content_hash',
  'authority_requirements.pack_id',
  'authority_requirements.pack_version',
  'authority_requirements.ref',
  'authority_requirements.requirement_key',
  'authority_requirements.rule_status',
  'authority_requirements.service_key',
  'authority_requirements.stage',
  'authority_requirements.title_ar',
  'authority_requirements.title_en',
  'grt_workflow_decision.outcome',
  'grt_workflow_decision.record_type',
  'grt_workflow_decision.step_key',
  'grt_workflow_instance.close_outcome',
  'grt_workflow_instance.close_reason_code',
  'grt_workflow_instance.closed_by',
  'grt_workflow_instance.decisive_outcome',
  'grt_workflow_instance.extra_constraints',
  'grt_workflow_instance.facts_public',
  'grt_workflow_instance.plan',
  'grt_workflow_instance.record_type',
  'grt_workflow_instance.status',
  'grt_workflow_instance.submitter_ids',
  'grt_workflow_instance.template_key',
  'grt_workflow_step.candidates',
  'grt_workflow_step.outcome',
  'grt_workflow_step.record_type',
  'grt_workflow_step.status',
  'grt_workflow_step.step_key',
  'record_number_counter.series',
  'workflow_decision.outcome',
  'workflow_decision.step_key',
  'workflow_instance.close_outcome',
  'workflow_instance.close_reason_code',
  'workflow_instance.closed_by',
  'workflow_instance.decisive_outcome',
  'workflow_instance.extra_constraints',
  'workflow_instance.facts_public',
  'workflow_instance.plan',
  'workflow_instance.record_type',
  'workflow_instance.status',
  'workflow_instance.submitter_ids',
  'workflow_instance.template_key',
  'workflow_step.candidates',
  'workflow_step.outcome',
  'workflow_step.status',
  'workflow_step.step_key',
  'workflow_timer.kind',
  'workflow_timer.status',
];

const GUARDED_CLASSES: ReadonlySet<TableClass> = new Set(['WSH', 'GRT', 'TND']);

export interface TextColumnOptions {
  readonly schema?: string;
  readonly tableClasses?: Readonly<Record<string, TableClass>>;
}

/** The `table.column` names of every text or JSON column that `pm_app` can insert or update. */
export async function findWritableTextColumns(
  pool: Pool,
  options: TextColumnOptions = {},
): Promise<readonly string[]> {
  const tableClasses = options.tableClasses ?? TABLE_CLASSES;
  const { rows } = await pool.query<{ table_name: string; column_name: string }>(
    `select c.relname as table_name, a.attname as column_name
       from pg_attribute a
       join pg_class c on c.oid = a.attrelid and c.relkind in ('r', 'p') and not c.relispartition
       join pg_namespace n on n.oid = c.relnamespace and n.nspname = $1
       join pg_type t on t.oid = a.atttypid
       left join pg_type element on element.oid = t.typelem and t.typcategory = 'A'
      where a.attnum > 0 and not a.attisdropped
        and (t.typcategory = 'S' or t.typname in ('json', 'jsonb')
             or element.typcategory = 'S' or element.typname in ('json', 'jsonb'))
        and (has_column_privilege('pm_app', c.oid, a.attnum, 'INSERT')
             or has_column_privilege('pm_app', c.oid, a.attnum, 'UPDATE'))
      order by 1, 2`,
    [options.schema ?? 'public'],
  );
  return rows
    .filter((row) => {
      const tableClass = tableClasses[row.table_name];
      return tableClass !== undefined && GUARDED_CLASSES.has(tableClass);
    })
    .map((row) => `${row.table_name}.${row.column_name}`);
}
