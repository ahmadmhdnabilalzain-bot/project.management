import { TABLE_CLASSES, type TableClass } from '../../src/platform/database/table-classes.js';

/** The reviewed table-class registry in "schema.table" form, shared by the RLS fitness checks. */
export const REVIEWED_TABLE_CLASSES: Readonly<Record<string, TableClass>> = Object.fromEntries(
  Object.entries(TABLE_CLASSES).map(([table, tableClass]) => [`public.${table}`, tableClass]),
);

/** Classes whose rows are project-scoped: they carry `project_id` and the `tenant_project_scope` policy. */
export const PROJECT_SCOPED_CLASSES: ReadonlySet<string> = new Set([
  'WSH',
  'GRT',
  'PRV',
  'CON',
  'TND',
  'MBR',
]);

/**
 * PRV tables that belong to an organisation and not to a project: "schema.table" -> why. They
 * carry no `project_id`, their scope policy is `tenant_isolation`, and their holder policy must be
 * exactly `owner_org_id = app.party_org_id` (ADR-0005 Amendment 2 section 2).
 */
export const ORGANISATION_SCOPED_TABLES: Readonly<Record<string, string>> = {
  'public.company_document': 'A company’s papers are the same on every project.',
  'public.org_stamp': 'A company’s stamp is the same on every project.',
  'public.org_stamp_signatory': 'Authority to apply a company’s stamp is not a project’s.',
  'public.org_stamp_version': 'A company’s stamp is the same on every project.',
  'public.person_document': 'The documents travel with the person across projects.',
  'public.pay_line':
    'An employer pays its own people for the month, whatever projects they worked on.',
  'public.pay_run': 'A company runs one pay month for all its projects.',
  'public.person_record': 'A person belongs to an organisation and works on several projects.',
  'public.worker': 'A person belongs to an organisation and works on several projects.',
};

/**
 * The restrictive policy each non-WSH project-scoped class must carry next to
 * `tenant_project_scope` (ADR-0005 Amendments 2, 4 and 10). The names are the contract between the
 * migrations that add those tables and the fitness rule; a class policy under another name does
 * not count.
 */
export const CLASS_RESTRICTIVE_POLICY: Readonly<Record<string, string>> = {
  GRT: 'grt_record_grant',
  PRV: 'prv_owner_org',
  CON: 'con_contract_party',
  TND: 'tender_membership',
  MBR: 'mbr_membership',
};

/**
 * Tables that exist but are not classified yet: "schema.table" -> the class it is expected to
 * take and which slice classifies it. The list only shrinks: `table-unclassified` fires for a table
 * on neither the registry nor this list, and `pending-entry-stale` fires for an entry that is
 * now classified or no longer exists, so finishing a slice means deleting its line here.
 */
export const UNCLASSIFIED_PENDING: Readonly<Record<string, string>> = {
  'public.audit_event': 'TEN; classified with the audit slice.',
  'public.idempotency_key': 'TEN; classified with the idempotency slice follow-up.',
  'public.inbox_event': 'TEN; classified with the outbox consumer follow-up.',
  'public.location_nodes': 'WSH; classified with the project-structure scope follow-up.',
  'public.memberships': 'TEN; classified with the tenancy follow-up.',
  'public.organisations': 'TEN; classified with the tenancy follow-up.',
  'public.outbox_event': 'TEN; classified with the outbox follow-up.',
  'public.participants': 'WSH; classified with the party-catalogue slice.',
  'public.project_member_roles': 'WSH; classified with the project-members follow-up.',
  'public.project_members': 'WSH; classified with the project-members follow-up.',
  'public.projects': 'WSH; classified with the project-structure scope follow-up.',
  'public.tenants': 'TEN; classified with the tenancy follow-up.',
  'public.user_invitations': 'TEN; classified with the tenancy follow-up.',
  'public.users': 'TEN; classified with the tenancy follow-up.',
  'public.wbs_nodes': 'WSH; classified with the project-structure scope follow-up.',
};
