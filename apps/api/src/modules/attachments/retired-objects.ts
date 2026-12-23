import { failureFields } from './attachment.log-fields.js';
import type { AttachmentLogger } from './attachment.storage.js';
import { callStorage } from './storage-call.js';
import type { ObjectStorage } from '../../platform/storage/index.js';

/** The stored object of a removed file that never passed its scan. */
export interface UncheckedObject {
  readonly attachmentId: string;
  readonly storageKey: string;
}

/**
 * Deletes what a removal leaves behind. The sweeps keep the stored object of a removed file, which
 * is right for one that was checked and wrong for one that never was. Call it after the removal
 * has committed: a removal that rolls back must keep its object.
 */
export class RetiredObjects {
  constructor(
    private readonly storage: Pick<ObjectStorage, 'delete'>,
    private readonly logger: Pick<AttachmentLogger, 'warn'>,
  ) {}

  async discard(objects: readonly UncheckedObject[]): Promise<void> {
    for (const { attachmentId, storageKey } of objects) {
      try {
        await callStorage(() => this.storage.delete(storageKey));
      } catch (error) {
        // The file is removed either way, so the request still succeeds.
        this.logger.warn(
          { attachmentId, ...failureFields(error) },
          'Could not delete the object of a removed, unchecked file; no sweep removes it',
        );
      }
    }
  }
}
