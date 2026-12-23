/**
 * The records of the materials area as `data/*.yaml` holds them. Every `*_day` is a whole number
 * of days from today.
 */
export const CATEGORIES = [
  'floors',
  'walls_ceilings',
  'structure',
  'facade_roof',
  'services',
  'fire',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const MATERIAL_STATUSES = [
  'approved',
  'approved_with_comments',
  'in_review',
  'rejected',
  'superseded',
] as const;
export type MaterialStatus = (typeof MATERIAL_STATUSES)[number];

export interface Certificate {
  readonly title: string;
  readonly number: string;
  readonly issued_day: number;
  readonly lab_company: string;
  readonly result: 'passed';
}

export interface Material {
  readonly id: string;
  readonly ref: string;
  readonly name: string;
  readonly name_ar: string;
  readonly category: Category;
  readonly picture: string;
  readonly maker: string;
  readonly model: string;
  readonly spec_section: string;
  readonly spec_title: string;
  readonly used_in: string;
  readonly supplier_company: string;
  readonly responsible_company: string;
  readonly reviewer_company: string;
  readonly status: MaterialStatus;
  readonly replaced_by: string | null;
  readonly submittal_no: string;
  readonly round: number;
  readonly submitted_day: number;
  readonly decided_day: number | null;
  readonly decided_by: string | null;
  readonly decision_note: string | null;
  readonly published: boolean;
  readonly properties: readonly { readonly label: string; readonly value: string }[];
  readonly certificates: readonly Certificate[];
}

/** A check on site of what is installed against what was approved. */
export interface MaterialCheck {
  readonly id: string;
  readonly material: string;
  readonly number: string;
  readonly location: string;
  readonly checked_by: string;
  readonly checked_day: number;
  readonly result: 'matches' | 'differs';
  readonly note: string;
  readonly installed_picture: string;
}

export type Inspection =
  'accepted' | 'accepted_with_remarks' | 'refused_partial' | 'refused' | 'pending';

export interface Delivery {
  readonly id: string;
  readonly material: string;
  readonly delivery_note_no: string | null;
  readonly supplier_company: string;
  readonly buyer_company: string;
  readonly due_day: number;
  readonly received_day: number | null;
  readonly unit: string;
  readonly ordered_qty: number;
  readonly delivered_qty: number | null;
  readonly refused_qty: number;
  readonly inspection: Inspection | null;
  readonly inspection_no: string | null;
  readonly inspected_by: string | null;
  readonly remark: string | null;
  readonly storage_place: string | null;
  readonly unit_price_aed: number;
}

export interface StockLine {
  readonly id: string;
  readonly material: string;
  readonly holder_company: string;
  readonly unit: string;
  readonly on_hand: number;
  readonly minimum: number;
  readonly used_per_week: number;
  readonly storage_place: string;
}

export interface LongLead {
  readonly id: string;
  readonly name: string;
  readonly name_ar: string;
  readonly picture: string;
  readonly quantity: string;
  readonly supplier_company: string;
  readonly responsible_company: string;
  readonly stages: readonly {
    readonly key: 'ordered' | 'factory_test' | 'shipped' | 'due_on_site';
    readonly day: number;
    readonly done: boolean;
  }[];
  readonly needed_day: number;
  readonly note: string;
}
