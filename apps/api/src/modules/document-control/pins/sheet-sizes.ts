/**
 * The page sizes of a drawing revision, in points as displayed. Nothing records them yet (design
 * `drawing-pins.md`, step 2): until then the port knows none, and every carried pin asks a person.
 */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export interface SheetSize {
  readonly width: number;
  readonly height: number;
}

export const SHEET_SIZES = Symbol('SHEET_SIZES');

export interface SheetSizes {
  /** By page number, from 1. Empty when the revision was never measured. */
  of(tx: TenantTransaction, revisionId: string): Promise<ReadonlyMap<number, SheetSize>>;
}

export const unmeasuredSheets: SheetSizes = { of: () => Promise.resolve(new Map()) };

/** R-33: the same sheet when width and height agree within 0.5 %. */
export function sameSheet(a: SheetSize | undefined, b: SheetSize | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  const agrees = (x: number, y: number) => Math.abs(x - y) <= Math.max(x, y) * 0.005;
  return agrees(a.width, b.width) && agrees(a.height, b.height);
}
