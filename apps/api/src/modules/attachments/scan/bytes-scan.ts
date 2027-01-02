import { randomUUID } from 'node:crypto';
import type { ObjectStorage } from '../../../platform/storage/index.js';
import { pendingKeyFor } from '../attachment.storage.js';
import type { ScanVerdict, VirusScanner } from './virus-scanner.js';

/**
 * Scans a small file that arrived in a request body and is never an attachment, such as a stamp
 * image. The copy the scanner reads is removed at once; if that fails, the orphan sweep removes it.
 */
export class BytesScan {
  constructor(
    private readonly storage: ObjectStorage,
    private readonly scanner: VirusScanner,
  ) {}

  /** `ownerId` stands where an upload has its project: the key must have the shape of a pending one. */
  async scan(
    owner: { readonly tenantId: string; readonly ownerId: string },
    file: { readonly bytes: Uint8Array; readonly contentType: string },
  ): Promise<ScanVerdict> {
    const key = pendingKeyFor({ tenantId: owner.tenantId, projectId: owner.ownerId }, randomUUID());
    await this.storage.putPending({ key, contentType: file.contentType, body: file.bytes });
    try {
      return await this.scanner.scan({ key, sizeBytes: file.bytes.byteLength });
    } finally {
      await this.storage.delete(key);
    }
  }
}
