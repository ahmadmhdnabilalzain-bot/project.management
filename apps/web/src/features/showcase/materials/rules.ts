/** What each party sees of the materials area, and the figures worked out from the records. */
import type { Delivery, LongLead, Material, StockLine } from './model';

export interface Viewer {
  readonly companyId: string;
  /** The client side is the developer, its project manager and its cost consultant. */
  readonly side: 'client' | 'consultant' | 'contractor';
}

/** The client side sees what was approved, and nothing before (material-samples design MS-2). */
export function visibleMaterials(materials: readonly Material[], viewer: Viewer): Material[] {
  if (viewer.side !== 'client') return [...materials];
  return materials.filter(({ status }) => status !== 'in_review' && status !== 'rejected');
}

/** A contractor sees its own deliveries and stock; the client side and consultants see all. */
export const seesRecordsOf = (companyId: string, viewer: Viewer): boolean =>
  viewer.side !== 'contractor' || viewer.companyId === companyId;

/** A price is the buyer's own (L-039, L-055). */
export const priceFor = (delivery: Delivery, viewer: Viewer): number | undefined =>
  viewer.companyId === delivery.buyer_company ? delivery.unit_price_aed : undefined;

/** Whole days the stock on hand lasts at the current use; `undefined` when none is used. */
export const daysOfCover = ({ on_hand, used_per_week }: StockLine): number | undefined =>
  used_per_week > 0 ? Math.floor((on_hand / used_per_week) * 7) : undefined;

/** What runs out within two weeks. */
export const COVER_WARNING_DAYS = 14;

/** Days the item is due on site after it is needed; zero when it is in time. */
export function delayDays({ stages, needed_day }: LongLead): number {
  const due = stages.find((stage) => stage.key === 'due_on_site');
  return due === undefined ? 0 : Math.max(0, due.day - needed_day);
}
