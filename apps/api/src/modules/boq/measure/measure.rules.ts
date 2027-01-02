/** What every measuring action shares: the refusals, the computing, and the audit line. */
import type { CreateBoqMeasurement } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { BoqAccess, BoqCaller } from '../boq.access.js';
import type { BoqAudit } from '../boq.audit.js';
import { boqBadOutline, boqNoScale, boqUnitMismatch } from '../boq.errors.js';
import { measure, MeasureRefused, totalFor, type Carried, type MeasureInput } from './geometry.js';
import type { StoredMeasurement } from './measure.repository.js';

const REFUSALS = {
  noScale: boqNoScale,
  tooFewPoints: boqBadOutline,
  crossing: boqBadOutline,
  noArea: boqBadOutline,
  unitMismatch: boqUnitMismatch,
  belowNothing: boqUnitMismatch,
  nothingMeasured: boqUnitMismatch,
} as const;

/** The geometry's refusals, as the caller is told them. */
export function refusing<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof MeasureRefused) throw REFUSALS[error.fault]();
    throw error;
  }
}

export const computed = (input: MeasureInput) => refusing(() => measure(input));

/** The result of a stored outline under a scale and a multiplier. */
export const recomputed = (
  row: StoredMeasurement,
  mmPerPoint: number | undefined,
  multiplier: number | null,
) =>
  computed({
    kind: row.kind as CreateBoqMeasurement['kind'],
    points: row.points,
    mmPerPoint,
    multiplier: multiplier ?? undefined,
  });

const carried = (row: StoredMeasurement): Carried => ({
  value: row.value,
  unit: row.unit as Carried['unit'],
  isDeduction: row.isDeduction,
});

export const quantityOf = (unit: string, parts: readonly StoredMeasurement[]) =>
  refusing(() => totalFor(unit, parts.map(carried)));

/** The same, or `null` where the measurements make no quantity of that unit. */
export function quantityOrNull(unit: string, parts: readonly StoredMeasurement[]): string | null {
  try {
    return totalFor(unit, parts.map(carried));
  } catch (error) {
    if (error instanceof MeasureRefused) return null;
    throw error;
  }
}

export interface MeasureNote {
  readonly action: string;
  readonly recordType: 'drawing_scale' | 'boq_measurement';
  readonly row: { id: string; drawingId: string; revisionId: string; pageNo: number };
}

export interface MeasureDependencies {
  readonly access: Pick<BoqAccess, 'require' | 'may'>;
  readonly audit: BoqAudit;
}

export async function noteMeasure(
  audit: BoqAudit,
  tx: TenantTransaction,
  caller: BoqCaller,
  { action, recordType, row }: MeasureNote,
): Promise<void> {
  await audit.record(tx, {
    actorType: 'user',
    actorId: caller.principal.userId,
    action,
    recordType,
    recordId: row.id,
    after: {
      projectId: caller.projectId,
      participantId: caller.participantId,
      drawingId: row.drawingId,
      revisionId: row.revisionId,
      page: row.pageNo,
    },
  });
}
