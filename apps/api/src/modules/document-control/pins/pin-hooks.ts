import { drawingRevisionSharedV1 } from '@pm/contracts';
import type { Outbox } from '../../../platform/events/outbox.js';
import { carryPins, type PinHooks } from './carry.js';
import type { SheetSizes } from './sheet-sizes.js';

/** The pins' part in the life of a revision: measure its sheets at share, carry at publish. */
export function pinHooks(sizes: SheetSizes, outbox: Outbox): PinHooks {
  return {
    async shared(tx, { projectId, orgId, drawingId, revisionId, userId, version }) {
      await outbox.emit(tx, drawingRevisionSharedV1, {
        projectId,
        aggregateId: revisionId,
        aggregateVersion: version,
        actor: { type: 'user', id: userId },
        payload: { drawing_id: drawingId, revision_id: revisionId, org_id: orgId },
      });
    },
    published: carryPins(sizes),
  };
}
