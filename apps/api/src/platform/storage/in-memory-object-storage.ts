import {
  type CopyInput,
  type ObjectHead,
  ObjectChangedError,
  ObjectStorage,
  ObjectStorageError,
  ObjectTooLargeError,
  type PresignedRequest,
  type PresignGetInput,
  type PresignPutInput,
} from './object-storage.js';

interface StoredObject {
  /** Present when the test supplied content (for the scanner); sizes alone are enough otherwise. */
  readonly bytes?: Uint8Array;
  readonly sizeBytes: number;
  readonly contentType: string | undefined;
  readonly etag: string;
}

/**
 * In-memory {@link ObjectStorage} for unit tests. "Uploading" is `simulateUpload`, which
 * stands in for the client's PUT to the presigned URL. Presigned URLs are fake and carry
 * the key and expiry so tests can assert on them.
 */
export class InMemoryObjectStorage extends ObjectStorage {
  private readonly objects = new Map<string, StoredObject>();
  private etagCounter = 0;

  constructor(private readonly now: () => Date = () => new Date()) {
    super();
  }

  simulateUpload(
    key: string,
    sizeBytes: number,
    contentType: string | undefined,
    bytes?: Uint8Array,
  ): void {
    this.etagCounter += 1;
    this.objects.set(key, {
      sizeBytes,
      contentType,
      etag: `"etag-${String(this.etagCounter)}"`,
      ...(bytes === undefined ? {} : { bytes }),
    });
  }

  keys(): string[] {
    return [...this.objects.keys()].sort();
  }

  presignPut(input: PresignPutInput): Promise<PresignedRequest> {
    return Promise.resolve({
      url: `https://storage.test/${input.key}?X-Amz-Signature=fake`,
      method: 'PUT',
      headers: {
        'content-type': input.contentType,
        'content-length': String(input.sizeBytes),
      },
      expiresAt: new Date(this.now().getTime() + input.expiresInSeconds * 1000),
    });
  }

  presignGet(input: PresignGetInput): Promise<PresignedRequest> {
    return Promise.resolve({
      url: `https://storage.test/${input.key}?X-Amz-Signature=fake`,
      method: 'GET',
      headers: {},
      expiresAt: new Date(this.now().getTime() + input.expiresInSeconds * 1000),
    });
  }

  head(key: string): Promise<ObjectHead | undefined> {
    const found = this.objects.get(key);
    return Promise.resolve(found === undefined ? undefined : { ...found });
  }

  copy(input: CopyInput): Promise<void> {
    const source = this.objects.get(input.sourceKey);
    if (source?.etag !== input.expectedSourceEtag) {
      return Promise.reject(new ObjectChangedError());
    }
    this.etagCounter += 1;
    this.objects.set(input.destinationKey, {
      ...source,
      etag: `"etag-${String(this.etagCounter)}"`,
    });
    return Promise.resolve();
  }

  readBytes(key: string, maxBytes: number): Promise<Uint8Array> {
    const found = this.objects.get(key);
    if (found === undefined) {
      return Promise.reject(new ObjectStorageError('readBytes'));
    }
    if (found.sizeBytes > maxBytes) {
      return Promise.reject(new ObjectTooLargeError(found.sizeBytes, maxBytes));
    }
    // An object uploaded without content reads as zero-filled bytes of its declared size.
    return Promise.resolve(found.bytes ?? new Uint8Array(found.sizeBytes));
  }

  delete(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }
}
