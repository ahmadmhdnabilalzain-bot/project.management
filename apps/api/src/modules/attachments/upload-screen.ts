import { randomUUID } from 'node:crypto';
import { Injectable, Inject } from '@nestjs/common';
import { ObjectStorage } from '../../platform/storage/index.js';
import { pendingKeyFor } from './attachment.storage.js';
import { type ScanVerdict, VirusScanner } from './scan/virus-scanner.js';

/**
 * Scans bytes that are read once and never kept as an attachment, such as a file to import. The
 * copy the scanner reads lies under the pending prefix, so the bucket's lifecycle rule and the
 * orphan sweep remove it if this process dies before it does.
 */
@Injectable()
export class UploadScreen {
  constructor(
    @Inject(ObjectStorage) private readonly storage: ObjectStorage,
    @Inject(VirusScanner) private readonly scanner: VirusScanner,
  ) {}

  /** Rejects with {@link ScanFailedError} when the scanner reaches no verdict: nothing is clean by default. */
  async screen(
    scope: { readonly tenantId: string; readonly projectId: string },
    bytes: Uint8Array,
    contentType: string,
  ): Promise<ScanVerdict> {
    const key = pendingKeyFor(scope, randomUUID());
    await this.storage.put({ key, contentType, body: bytes });
    try {
      return await this.scanner.scan({ key, sizeBytes: bytes.byteLength });
    } finally {
      await this.storage.delete(key);
    }
  }
}
