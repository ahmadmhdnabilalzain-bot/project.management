/**
 * The stage gate (tender design sections 2.2 and 2.3): a project stage allows or blocks the writes
 * of whole record families. Reads are never gated, so a record stays readable when the stage moves
 * on. It is a second check after `decide` allows, because the caller has the permission and the
 * state of the project is what blocks the action.
 */
import { isReadLike } from './decision-rules.js';
import type { Permission } from './generated/catalogue.js';

export const PROJECT_STAGES = [
  'appointment',
  'design',
  'tender',
  'award',
  'construction',
  'handover',
] as const;
export type ProjectStage = (typeof PROJECT_STAGES)[number];

type Resource = Permission extends `${infer Name}:${string}` ? Name : never;

/** The stages in which each family may be written. */
const FAMILY_STAGES = {
  always: PROJECT_STAGES,
  designDocuments: ['design', 'tender', 'award', 'construction', 'handover'],
  tendering: ['design', 'tender', 'award', 'construction'],
  contracts: ['award', 'construction', 'handover'],
  submissions: ['award', 'construction', 'handover'],
  programme: ['award', 'construction'],
  site: ['construction', 'handover'],
  completion: ['construction', 'handover'],
  changes: ['construction', 'handover'],
  payments: ['construction', 'handover'],
} as const satisfies Record<string, readonly ProjectStage[]>;
export type StageFamily = keyof typeof FAMILY_STAGES;

/**
 * Enabling works (piling, shoring) start while the main contract is still in tender. A project
 * marked for early works opens these families from `design` on.
 */
const EARLY_WORKS_FAMILIES: ReadonlySet<StageFamily> = new Set([
  'contracts',
  'submissions',
  'programme',
  'site',
  'changes',
  'payments',
]);
const EARLY_WORKS_STAGES: ReadonlySet<ProjectStage> = new Set(['design', 'tender', 'award']);

/** Every resource of the catalogue, once. A new resource does not compile until it is placed. */
export const STAGE_FAMILY_RESOURCES = {
  always: [
    // A consultant is appointed in any stage; the contract register refuses the other kinds itself.
    'contract',
    'tenant',
    'organisation',
    'user',
    'role',
    'project',
    'participant',
    'lbs',
    'wbs',
    'calendar',
    'rulepack',
    'document',
    'attachment',
    'workflow_template',
    'approval_step',
    'form_template',
    'form_submission',
    'notification',
    'notification_pref',
    'dashboard',
    'report',
    'report_schedule',
    'my_work',
    'ball_in_court',
    'search',
    'audit_log',
    'api_key',
    'webhook',
    'import_job',
    'signature',
    'drawing_pin',
    'qr_code',
    'portal_link',
    'transmittal',
    'correspondence',
    'noc',
    'report_profile',
    'meeting',
    'minutes',
    'meeting_action',
    'green',
    'boq',
    'rate_buildup',
    'tender',
    'bid_decision',
    'rfq',
    'bond',
    'insurance_policy',
    'risk',
    'dispute_matter',
    'feasibility_model',
    'mobilisation',
    'jv_venture',
    'cashflow_forecast',
    'worker',
    'worker_document',
    'worker_certificate',
    'competency_requirement',
    'attendance_device',
    'payroll',
    'wps',
    'camp',
    'mr',
    'po',
    'shipment',
    'landed_cost',
    'vendor',
    'plant',
    'plant_certificate',
    'booking',
    'lesson',
    'budget',
    'commitment',
    'actual',
    'forecast',
    'revenue',
    'wip',
    'taxinvoice',
    'vendorinvoice',
    'trn',
    'vat',
    'vatreturn',
    'rcm',
    'ct',
    'tp',
    'fx',
    'payment',
    'bank_profile',
    'pdc',
    'journal',
    'erp',
    'period',
    'margin',
    'vatpolicy',
    'authority_inspection',
    'soil_investigation',
    'periodic_report',
    'org_chart',
    'milestone',
    'markup',
    'review_action',
    'stamp',
    'invitation',
    'operator_access',
    'user_session',
    'ai_hint',
    'ai_document',
    'ai_settings',
    'code_basis',
    'ai_platform',
    'ai_assistant',
    'client_decision',
    'responsibility',
    'emergency_plan',
    'project_stage',
    'plant_hire',
    'plant_offhire',
    'plant_condition',
    'weather_rule',
    'person_document',
    'person_certificate',
    'company_document',
    'compliance_status',
    'compliance_settings',
    'document_type',
    'document_requirement',
    'pro_case',
    'expiry_watch',
    'position',
    'chat_dm',
    'chat_channel',
    'chat_message',
    'chat_hold',
    'incident',
    'incident_action',
    'incident_access',
    'incident_cost',
    'hse_observation',
    'ptw',
    'tbt',
    'heat_log',
    'midday_schedule',
    'man_hours',
    'weather_observation',
    'weather_hold',
    'lift_plan',
    'attendance_event',
    'attendance_day',
    'attendance_review',
    'attendance_headcount',
    'timesheet',
    'plant_timesheet',
  ],
  // Requirements of a system are written while it is designed (L-083).
  designDocuments: ['drawing', 'drawing_note', 'bim_link', 'requirement'],
  tendering: [
    'tender_package',
    'tender_invitation',
    'tender_clarification',
    'tender_addendum',
    'tender_bid',
    'tender_evaluation',
    'tender_price',
    'tender_award',
  ],
  // `contract` is under `always`, so `contract:approve` and `contract:close` are not gated here
  // either: the route that first uses one checks the stage itself (contract-stage-gate.test.ts).
  contracts: ['contract_notice', 'contract_event', 'subcontract'],
  submissions: [
    'submittal',
    'submission_plan',
    'subcontractor_contact',
    'rfi',
    'itp',
    'approved_sample',
  ],
  programme: ['schedule', 'baseline'],
  site: [
    'dsr',
    'progress',
    'progress_report',
    'delay_event',
    'evidence',
    'look_ahead',
    'evm',
    'wir',
    'mir',
    'ncr',
    'labtest',
    'material_check',
    'delivery',
    'site_stock',
    'stock',
    'grn',
    'pour',
    'blocker',
    'hsekpi',
    'waste',
    'envlog',
    'wir_comment_action',
    'site_certified_item',
  ],
  completion: [
    'snag',
    'tc',
    'toc',
    'dlc',
    'warranty',
    'dlp',
    'cobie',
    'facility_asset',
    'closeout',
  ],
  changes: ['variation', 'deviation', 'eot_claim', 'back_charge'],
  payments: ['ipc', 'subcontract_payment'],
} as const satisfies Record<StageFamily, readonly Resource[]>;

type Unplaced = Exclude<Resource, (typeof STAGE_FAMILY_RESOURCES)[StageFamily][number]>;
const EVERY_RESOURCE_IS_PLACED: [Unplaced] extends [never] ? true : Unplaced = true;

const familyByResource: ReadonlyMap<string, StageFamily> = new Map(
  (Object.keys(STAGE_FAMILY_RESOURCES) as StageFamily[]).flatMap((family) =>
    STAGE_FAMILY_RESOURCES[family].map((resource) => [resource, family] as const),
  ),
);

const parts = (permission: Permission): { resource: string; action: string } => {
  const [resource = '', action = ''] = permission.split(':');
  return { resource, action };
};

/** Taking a copy of a record changes nothing: still a read here. */
const COPY_ACTIONS: ReadonlySet<string> = new Set(['download', 'export']);

/** Set-up work on a gated resource: numbering patterns are agreed before the first drawing exists. */
const SET_UP_PERMISSIONS: ReadonlySet<Permission> = new Set(['drawing:manage_register']);

/**
 * Record types the stage never refuses although their permission is otherwise gated. Safety and
 * people records do not wait for a stage (tender design section 2.2), and typed weather is written
 * under the daily report's permission. Adding a type is a security decision.
 */
const TYPES_NEVER_GATED: ReadonlyMap<string, ReadonlySet<Permission>> = new Map([
  ['weather_entry', new Set<Permission>(['dsr:edit'])],
]);

/** True when this record type is written at every stage under this permission. */
export function isExemptFromStageGate(permission: Permission, resourceType?: string): boolean {
  return TYPES_NEVER_GATED.get(resourceType ?? '')?.has(permission) === true;
}

/** True when the stage of the project can refuse this permission. */
export function isStageGated(permission: Permission): boolean {
  const { resource, action } = parts(permission);
  if (isReadLike(action) || COPY_ACTIONS.has(action) || SET_UP_PERMISSIONS.has(permission)) {
    return false;
  }
  return familyByResource.get(resource) !== 'always';
}

/** Fails closed: an unknown resource or stage allows no gated write. */
export function stageAllows(
  permission: Permission,
  stage: ProjectStage,
  earlyWorks = false,
): boolean {
  if (!isStageGated(permission)) return EVERY_RESOURCE_IS_PLACED;
  const family = familyByResource.get(parts(permission).resource);
  if (family === undefined) return false;
  const allowed: readonly ProjectStage[] = FAMILY_STAGES[family];
  if (allowed.includes(stage)) return true;
  return earlyWorks && EARLY_WORKS_FAMILIES.has(family) && EARLY_WORKS_STAGES.has(stage);
}
