/**
 * Every product module, the one list the API, the relay, the worker and the web share. A module
 * that is not listed here cannot be wired (`apps/api/src/modules/registry.ts`, the web nav and
 * route entries are typed against these ids). Design: `docs/design/module-switch.md`.
 */

export interface ModuleRequirement {
  /** A module that must be on while this one is on. */
  readonly module: string;
  /** The design need behind it, shown to the operator when the setting breaks it. */
  readonly because: string;
}

interface ModuleDescription {
  /**
   * Permission resources (the part before `:`) this module serves. A resource may have several
   * owners and stops only when all of them are off. An unlisted resource is never refused.
   */
  readonly resources: readonly string[];
  /** Record types the module owns: attachments, inboxes, search and exports ask about these. */
  readonly recordTypes: readonly string[];
}

export type ProductModule =
  | (ModuleDescription & { readonly kind: 'core'; readonly reason: string })
  | (ModuleDescription & {
      readonly kind: 'switchable';
      readonly requires: readonly ModuleRequirement[];
      /** Set on a module that is on only where an installation names it, with the reason. */
      readonly offByDefault?: string;
    });

const core = (reason: string, resources: readonly string[] = []): ProductModule => ({
  kind: 'core',
  reason,
  resources,
  recordTypes: [],
});

export const PRODUCT_MODULES = {
  assistant: {
    kind: 'switchable',
    requires: [],
    resources: ['ai_assistant', 'ai_settings'],
    recordTypes: [
      'ai_budget_reservation',
      'ai_feature_settings',
      'ai_project_feature_settings',
      'assistant_conversation',
    ],
  },
  attachments: {
    ...core('Every record carries attachments (L-016).'),
    resources: ['attachment', 'document'],
  },
  attendance: {
    kind: 'switchable',
    requires: [],
    resources: [
      'attendance_day',
      'attendance_device',
      'attendance_event',
      'attendance_headcount',
      'attendance_review',
    ],
    recordTypes: ['attendance_device'],
  },
  boq: {
    kind: 'switchable',
    requires: [],
    resources: ['boq'],
    recordTypes: ['boq_bill'],
  },
  'auth-session': core('Browser sign-in and sessions (ADR-0011).'),
  'authority-approvals': {
    kind: 'switchable',
    requires: [],
    resources: ['authority_inspection', 'noc'],
    recordTypes: ['authority_inspection', 'authority_requirement'],
  },
  chat: {
    kind: 'switchable',
    requires: [],
    resources: ['chat_channel', 'chat_dm', 'chat_hold', 'chat_message'],
    recordTypes: ['chat_conversation', 'chat_message'],
  },
  contracts: {
    ...core('Parties, their roles and contract-restricted approvals hang on the register.'),
    resources: ['contract'],
  },
  dashboards: {
    ...core('The landing page of every party (L-038).'),
    resources: ['ball_in_court', 'dashboard'],
  },
  regulations: {
    kind: 'switchable',
    requires: [],
    resources: ['code_basis'],
    recordTypes: [],
    offByDefault:
      'No permission of the authorities to republish their texts is recorded (ADR-0008 H1).',
  },
  blockers: {
    kind: 'switchable',
    requires: [],
    resources: ['blocker'],
    recordTypes: ['blocker'],
  },
  'document-control': {
    kind: 'switchable',
    requires: [],
    resources: [
      'correspondence',
      'drawing',
      'drawing_note',
      'drawing_pin',
      'markup',
      'noc',
      'rfi',
      'subcontractor_contact',
      'submittal',
      'transmittal',
    ],
    recordTypes: [
      'drawing',
      'drawing_revision',
      'instruction_ai',
      'instruction_ei',
      'letter',
      'permit',
      'pin',
      'rfi',
      'rfi_answer',
      'site_memo',
      'subcontractor_contact',
      'submittal',
      'submittal_revision',
      'transmittal',
    ],
  },
  exports: core('Platform: every list is exported through it.'),
  forms: {
    kind: 'switchable',
    requires: [],
    resources: ['form_submission', 'form_template'],
    recordTypes: ['form_definition', 'form_submission', 'form_version'],
  },
  health: {
    ...core('Liveness and readiness probes, and what is installed.'),
    resources: ['tenant'],
  },
  handover: {
    kind: 'switchable',
    requires: [],
    resources: ['closeout', 'toc'],
    recordTypes: ['closeout_item', 'toc'],
  },
  'module-switches': core('Tells the web which modules are off.'),
  notifications: {
    ...core('Platform: every module notifies through it.'),
    resources: ['notification'],
  },
  openapi: core('The published description of the API.'),
  'org-chart': {
    kind: 'switchable',
    requires: [
      {
        module: 'staff-documents',
        because: 'its seats are roles of the staff catalogue (design staff documents 2.2)',
      },
    ],
    resources: ['org_chart', 'position'],
    recordTypes: ['project_position'],
  },
  'payment-claims': {
    kind: 'switchable',
    requires: [
      {
        module: 'contracts',
        because: 'a claim is raised under a main contract of the register (spec 05 section 5.0)',
      },
    ],
    resources: ['ipc'],
    recordTypes: ['payment_claim'],
  },
  progress: {
    kind: 'switchable',
    requires: [],
    resources: ['baseline', 'milestone', 'progress', 'schedule'],
    recordTypes: [
      'baseline_import',
      'baseline_programme',
      'milestone',
      'progress_alert',
      'progress_entry',
      'progress_verification',
      'progress_weight_set',
    ],
  },
  'project-structure': {
    ...core('Locations and work breakdown that records hang on.', ['wbs']),
    recordTypes: ['project'],
  },
  quality: {
    kind: 'switchable',
    requires: [
      {
        module: 'document-control',
        because:
          'inspections check the drawing revision and the approved submittal, and snags sit on drawing pins (design 04)',
      },
      { module: 'forms', because: 'inspection checklists are forms (design forms-builder)' },
    ],
    resources: ['itp', 'mir', 'ncr', 'snag', 'wir'],
    recordTypes: ['capa', 'mir', 'ncr', 'snag', 'wir'],
  },
  responsibility: {
    ...core('A raise is routed to a company through it.'),
    resources: ['responsibility'],
  },
  'commercial-terms': {
    kind: 'switchable',
    requires: [{ module: 'contracts', because: 'terms, notices and events belong to a contract' }],
    resources: ['contract_notice', 'contract_event'],
    recordTypes: ['contract_notice', 'contract_event'],
  },
  certificates: {
    kind: 'switchable',
    requires: [
      { module: 'contracts', because: 'a certificate is raised under a main contract' },
      { module: 'boq', because: 'it values the items of a bill of quantities' },
      { module: 'commercial-terms', because: 'retention comes from the terms of the contract' },
      { module: 'payment-claims', because: 'it is asked for by the permissions of claims' },
    ],
    resources: [],
    recordTypes: ['payment_certificate'],
  },
  subcontracts: {
    kind: 'switchable',
    requires: [
      { module: 'contracts', because: 'its terms and back-charges hang on a subcontract' },
    ],
    resources: ['subcontract', 'back_charge'],
    recordTypes: ['subcontract_term', 'back_charge'],
  },
  roster: {
    ...core('Who works on a project: attendance and staff documents build on it.'),
    resources: ['worker'],
  },
  site: {
    kind: 'switchable',
    requires: [],
    resources: ['dsr', 'meeting', 'minutes', 'meeting_action'],
    recordTypes: [
      'meeting',
      'meeting_series',
      'agenda_item',
      'meeting_minutes',
      'minutes_item',
      'meeting_action',
      'site_project_settings',
      'site_weather_entry',
    ],
  },
  search: core('One search over every module; it reads only what those that are on give it.'),
  signatures: core('Platform: approvals and stamps are sealed with it.', ['signature', 'stamp']),
  'staff-documents': {
    kind: 'switchable',
    requires: [],
    resources: [
      'company_document',
      'compliance_settings',
      'compliance_status',
      'document_requirement',
      'document_type',
      'expiry_watch',
      'person_certificate',
      'person_document',
      'pro_case',
    ],
    recordTypes: [
      'company_document',
      'compliance_settings',
      'document_requirement',
      'document_type',
      'person_document',
      'person_record',
    ],
  },
  tenancy: {
    ...core('Organisations, users and project membership: nothing works without them.'),
    resources: ['invitation', 'organisation', 'participant', 'project', 'role', 'user'],
    recordTypes: ['organisation'],
  },
  tendering: {
    kind: 'switchable',
    requires: [
      {
        module: 'contracts',
        because: 'a tender sits under a main contract of the register (design tender 4.4)',
      },
      {
        module: 'document-control',
        because: 'a tender package is made of drawings the register issued (design tender 4.4)',
      },
    ],
    resources: [
      'tender_addendum',
      'tender_award',
      'tender_bid',
      'tender_clarification',
      'tender_evaluation',
      'tender_invitation',
      'tender_package',
      'tender_price',
    ],
    recordTypes: ['tender', 'tender_invitation'],
  },
  variations: {
    kind: 'switchable',
    requires: [
      {
        module: 'contracts',
        because: 'a variation changes a contract of the register (design variations 3.2)',
      },
    ],
    resources: ['deviation', 'variation'],
    recordTypes: ['deviation', 'variation'],
  },
  workflow: core('Platform: every approval runs on it.'),
} as const satisfies Readonly<Record<string, ProductModule>>;

export type ProductModuleId = keyof typeof PRODUCT_MODULES;
