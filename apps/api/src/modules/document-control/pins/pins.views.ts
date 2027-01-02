import type { Pin } from '@pm/contracts';
import type { PinnedRecord } from '../../../platform/pins/pin-sources.js';
import type { PlacedPin } from './pins.repository.js';

/** A pin with the record the caller may read. */
export interface Shown extends PlacedPin {
  readonly record: PinnedRecord;
}

export function pinView({ pin, placement, record }: Shown, mayChange: boolean): Pin {
  return {
    id: pin.id,
    drawingId: pin.drawingId,
    revisionId: placement.revisionId,
    page: placement.pageNo,
    x: placement.x,
    y: placement.y,
    status: placement.status,
    record: { type: pin.subjectType, id: pin.subjectId, ...record },
    mayChange,
    rowVersion: pin.rowVersion,
  };
}
