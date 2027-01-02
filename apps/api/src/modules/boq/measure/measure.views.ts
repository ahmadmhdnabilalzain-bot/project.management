import type { BoqMeasurement, BoqScale } from '@pm/contracts';
import type { StoredMeasurement, StoredScale } from './measure.repository.js';

const numberOrNull = (value: string | null) => (value === null ? null : Number(value));

export function scaleView(row: StoredScale): BoqScale {
  const [from, to] = row.points ?? [];
  return {
    method: row.method as BoqScale['method'],
    points: from === undefined || to === undefined ? null : [from, to],
    distanceMm: numberOrNull(row.distanceMm),
    ratio: numberOrNull(row.ratio),
    mmPerPoint: Number(row.mmPerPoint),
    rowVersion: row.rowVersion,
  };
}

export function measurementView(
  row: StoredMeasurement,
  item: BoqMeasurement['item'],
): BoqMeasurement {
  return {
    id: row.id,
    page: row.pageNo,
    kind: row.kind as BoqMeasurement['kind'],
    points: [...row.points],
    multiplier: numberOrNull(row.multiplier),
    isDeduction: row.isDeduction,
    label: row.label,
    value: row.value,
    unit: row.unit as BoqMeasurement['unit'],
    item,
    rowVersion: row.rowVersion,
  };
}
