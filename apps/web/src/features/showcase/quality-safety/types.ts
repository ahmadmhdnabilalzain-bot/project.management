/**
 * The quality and safety records of the demo, in the shape of the seed files
 * (`docs/design/demo-seed/04-operations.yaml`, `13-provisional-emergency.yaml`,
 * `22-provisional-quality.yaml`, `28-provisional-safety.yaml`). Days are whole days from today.
 */

export type Outcome = 'pass' | 'pass_with_comments' | 'fail';
export type InspectionStatus = 'submitted' | 'scheduled' | 'inspected' | 'closed';

export interface ChecklistItem {
  readonly text: string;
  readonly text_ar: string;
}
export interface Checklist {
  readonly id: string;
  readonly name: string;
  readonly name_ar: string;
  readonly items: readonly ChecklistItem[];
}

/** What an inspection has besides its number, title, status, people and slot. */
export interface InspectionDetail {
  readonly trade: string;
  readonly title_ar: string;
  readonly company: string;
  readonly work_package: string | null;
  readonly requested_day: number;
  /** The hour of the slot; `null` while none is booked. */
  readonly booked_time: string | null;
  readonly floor: string;
  readonly zone: string;
  readonly zone_ar: string;
  readonly drawing: string | null;
  readonly checklist: string;
  readonly failed_items: readonly number[];
  readonly comment: string | null;
  readonly comment_ar: string | null;
  readonly material: string | null;
  readonly material_ar: string | null;
  readonly supplier_company: string | null;
  readonly delivery: string | null;
  readonly delivery_note_no: string | null;
  readonly quantity: number | null;
  readonly unit: string | null;
  readonly submittal: string | null;
}

export interface SeedInspection {
  readonly id: string;
  readonly number: string;
  readonly title: string;
  readonly status: InspectionStatus;
  readonly requested_by: string;
  readonly inspector: string;
  readonly scheduled_day: number | null;
  readonly outcome: Outcome | null;
}

export type Inspection = SeedInspection & InspectionDetail & { readonly kind: 'work' | 'material' };

export interface Ncr {
  readonly id: string;
  readonly ref: string;
  readonly source: string | null;
  readonly category: string;
  readonly severity: 'minor' | 'major' | 'critical';
  readonly description: string;
  readonly location: string;
  readonly responsible_company: string;
  readonly contract: string | null;
  readonly issuer_company: string;
  readonly raised_by: string;
  readonly status:
    | 'draft'
    | 'issued'
    | 'acknowledged'
    | 'responded'
    | 'rectified'
    | 'accepted'
    | 'closed'
    | 'void';
  readonly reinspection: 'passed' | 'failed' | null;
  readonly raised_day: number;
  readonly due_day: number;
  readonly delay_days_estimate: number | null;
  readonly disposition: string | null;
  readonly closed_day: number | null;
}

export interface NcrCost {
  readonly id: string;
  readonly ncr: string;
  readonly contract: string;
  readonly backcharge_decision: 'none_required' | 'estimated';
  readonly no_backcharge_basis?: string | null;
  readonly estimated_cost_aed: number | null;
}

/** Only what decides who reads a cost: the two companies of the contract. No contract amount. */
export interface ContractParties {
  readonly id: string;
  readonly parties: readonly string[];
}

export interface NcrStory {
  readonly ncr: string;
  readonly title: string;
  readonly title_ar: string;
  readonly description_ar: string;
  readonly location_ar: string;
  readonly cause: string;
  readonly cause_ar: string;
  readonly correction: string;
  readonly correction_ar: string;
  readonly prevention: string;
  readonly prevention_ar: string;
  readonly sketch: string;
  readonly drawing: string | null;
}

export interface Pour {
  readonly id: string;
  readonly ref: string;
  readonly element: string;
  readonly element_ar: string;
  readonly floor: string;
  readonly grade: string;
  readonly required_mpa: number;
  readonly cast_day: number;
  readonly volume_m3: number;
  readonly lab_company: string;
  readonly results_7: readonly number[];
  readonly results_28: readonly number[];
  readonly ncr: string | null;
}

export interface Room {
  readonly id: string;
  readonly name: string;
  readonly name_ar: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export type SnagStatus = 'open' | 'assigned' | 'rectified' | 'verified' | 'accepted';

export interface Snag {
  readonly id: string;
  readonly ref: string;
  readonly title: string;
  readonly title_ar: string;
  readonly trade: string;
  readonly company: string;
  readonly floor: string;
  readonly room: string;
  readonly x: number;
  readonly y: number;
  readonly priority: 1 | 2 | 3;
  readonly status: SnagStatus;
  readonly logged_day: number;
  readonly due_day: number;
  readonly logged_by: string;
}

export interface Named {
  readonly id: string;
  readonly name: string;
  readonly name_ar: string;
}

export type PermitType =
  | 'hot_works'
  | 'confined_space'
  | 'work_at_height'
  | 'deep_excavation'
  | 'lifting'
  | 'live_electrical';
export type PermitStatus = 'requested' | 'active' | 'suspended' | 'rejected' | 'closed';

export interface Permit {
  readonly id: string;
  readonly ref: string;
  readonly type: PermitType;
  readonly title: string;
  readonly title_ar: string;
  readonly floor: string;
  readonly zone: string;
  readonly zone_ar: string;
  readonly company: string;
  readonly requested_by: string;
  /** The office that issued it, never a person who asked: `contractor_safety_officer`. */
  readonly issued_by: string | null;
  readonly status: PermitStatus;
  readonly start_day: number;
  readonly start_time: string;
  readonly valid_hours: number;
  readonly hazards: readonly string[];
  readonly controls: readonly string[];
  /** Roles and counts only: no worker is ever named on a permit. */
  readonly team: readonly {
    readonly role: string;
    readonly trade: string;
    readonly count: number;
  }[];
  readonly note: string | null;
  readonly note_ar: string | null;
}

export interface ToolboxTalk {
  readonly id: string;
  readonly ref: string;
  readonly topic: string;
  readonly topic_ar: string;
  readonly day: number;
  readonly floor: string;
  readonly zone: string;
  readonly zone_ar: string;
  readonly presenter: string;
  readonly company: string;
  readonly language: 'en' | 'ar';
  readonly attendees: number;
}

export interface Observation {
  readonly id: string;
  readonly ref: string;
  readonly type: 'unsafe_act' | 'unsafe_condition' | 'good_practice';
  readonly risk: 'low' | 'medium' | 'high' | null;
  readonly title: string;
  readonly title_ar: string;
  readonly floor: string;
  readonly zone: string;
  readonly zone_ar: string;
  readonly raised_by: string;
  readonly assignee: string;
  readonly raised_day: number;
  readonly due_day: number;
  readonly status: 'open' | 'assigned' | 'closed';
  readonly action: string;
  readonly action_ar: string;
  readonly sketch: string | null;
}

export interface IncidentAction {
  readonly type: 'immediate' | 'corrective' | 'preventive';
  readonly text: string;
  readonly text_ar: string;
  readonly owner: string;
  readonly due_day: number;
  readonly done_day: number | null;
}

export interface Incident {
  readonly id: string;
  readonly ref: string;
  readonly class: 'near_miss' | 'first_aid' | 'medical_treatment';
  readonly potential_severity: 'minor' | 'major' | 'critical';
  readonly title: string;
  readonly title_ar: string;
  readonly day: number;
  readonly time: string;
  readonly floor: string;
  readonly zone: string;
  readonly zone_ar: string;
  readonly company: string;
  readonly summary: string;
  readonly summary_ar: string;
  readonly status: 'actions_open' | 'closed';
  readonly actions: readonly IncidentAction[];
}

export interface SafetyRecords {
  readonly last_lost_time_day: number;
  readonly hours_since_lost_time: number;
  readonly hours_this_month: number;
  readonly midday: {
    readonly window_start: string;
    readonly window_end: string;
    readonly ban_start: string;
    readonly ban_end: string;
    readonly days_checked: number;
    readonly alerts: number;
    readonly exemptions: number;
    readonly exemption_reason: string;
    readonly exemption_reason_ar: string;
  };
}

export interface EmergencyContact {
  readonly id: string;
  readonly emergency_kind: string;
  readonly call_order: number;
  readonly entry_kind: 'external' | 'named_contact' | 'position';
  readonly external?: string;
  readonly role_label?: string;
  readonly role_label_ar?: string;
  readonly employer?: string;
  readonly contact_name?: string;
  readonly phone?: string;
  readonly instruction?: string;
  readonly instruction_ar?: string;
}

export interface ExternalContact {
  readonly id: string;
  readonly label: string;
  readonly label_ar: string;
  readonly phone?: string;
  readonly public_number_code?: string;
}
