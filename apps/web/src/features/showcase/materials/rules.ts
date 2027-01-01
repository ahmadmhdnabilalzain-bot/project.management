/** What each party sees of the materials area, and the figures worked out from the records. */
import type { Viewer } from '../viewer';
import type { Delivery, LongLead, Material, MaterialStatus, StockLine, Submittal } from './model';

type Who = Pick<Viewer, 'side' | 'companyId'>;

/** A material may be ordered and delivered only with code A or B. */
export const isApproved = ({ status }: Pick<Material, 'status'>): boolean =>
  status === 'approved' || status === 'approved_with_comments';

const BY_CODE = {
  A: 'approved',
  B: 'approved_with_comments',
  C: 'revise',
  D: 'rejected',
} as const;

/** The state of a material, from its submittal. */
export function statusOf(
  submittal: Pick<Submittal, 'status' | 'review_code'> | undefined,
): MaterialStatus {
  if (submittal === undefined || submittal.status === 'draft') return 'to_be_submitted';
  // A code the developer has still to accept is not an approval yet.
  if (submittal.status === 'developer_approval') return 'in_review';
  if (submittal.review_code) return BY_CODE[submittal.review_code];
  return submittal.status === 'returned_incomplete' ? 'returned' : 'in_review';
}

/** A submittal in one of these states has not left the contractor: draft, or its own check. */
const WITH_CONTRACTOR: readonly string[] = [
  'draft',
  'submitted',
  'contractor_check',
  'returned_incomplete',
];

/** Whether the register holds this submittal for the viewer, so that a link to it finds it. */
export const mayOpenSubmittal = (
  material: Pick<Material, 'responsible_company'>,
  submittal: Pick<Submittal, 'status'>,
  viewer: Who,
): boolean =>
  !WITH_CONTRACTOR.includes(submittal.status) || viewer.companyId === material.responsible_company;

/** The client side sees what was approved, and nothing before (material-samples design MS-2). */
export const maySee = (material: Pick<Material, 'status'>, viewer: Who): boolean =>
  viewer.side !== 'client' || isApproved(material);

export const visibleMaterials = (materials: readonly Material[], viewer: Who): Material[] =>
  materials.filter((material) => maySee(material, viewer));

/** The client side and consultants see every company's records; anyone else only their own. */
export const seesRecordsOf = (companyId: string, viewer: Who): boolean =>
  viewer.side === 'client' || viewer.side === 'consultant' || viewer.companyId === companyId;

/** A price is the buyer's own (L-039, L-055). */
export const priceFor = (
  delivery: Pick<Delivery, 'buyer_company' | 'unit_price_aed'>,
  viewer: Who,
): number | undefined =>
  viewer.companyId === delivery.buyer_company ? delivery.unit_price_aed : undefined;

/** Whole days the stock on hand lasts at the current use; `undefined` when none is used. */
export const daysOfCover = ({
  on_hand,
  used_per_week,
}: Pick<StockLine, 'on_hand' | 'used_per_week'>): number | undefined =>
  used_per_week > 0 ? Math.floor((on_hand / used_per_week) * 7) : undefined;

/** What runs out within two weeks. */
export const COVER_WARNING_DAYS = 14;

/** Days the item is due on site after it is needed; zero when it is in time. */
export function delayDays({
  stages,
  needed_day,
}: {
  readonly stages: readonly Pick<LongLead['stages'][number], 'key' | 'day'>[];
  readonly needed_day: number;
}): number {
  const due = stages.find((stage) => stage.key === 'due_on_site');
  return due === undefined ? 0 : Math.max(0, due.day - needed_day);
}

/**
 * Nothing is delivered on a Sunday or on 1 January (`demo-tower-facts.md`): a day still to come
 * moves forward to the next working day, a day gone by moves back.
 */
export function workingDay(date: string, isPast: boolean): string {
  const at = new Date(`${date}T00:00:00Z`);
  while (at.getUTCDay() === 0 || date.slice(5) === '01-01') {
    at.setUTCDate(at.getUTCDate() + (isPast ? -1 : 1));
    date = at.toISOString().slice(0, 10);
  }
  return date;
}

/** What came in and was kept: everything delivered of a material, less what was refused. */
export const receivedOf = (
  materialId: string,
  deliveries: readonly Pick<Delivery, 'material' | 'delivered_qty' | 'refused_qty'>[],
): number =>
  deliveries
    .filter((d) => d.material === materialId && d.delivered_qty !== null)
    .reduce((total, d) => total + (d.delivered_qty ?? 0) - d.refused_qty, 0);

/** A delivery not yet received whose day has passed is late. */
export const deliveryState = ({ inspection, due_day }: Pick<Delivery, 'inspection' | 'due_day'>) =>
  inspection ?? (due_day < 0 ? ('late' as const) : ('expected' as const));
