import { createHash } from 'node:crypto';
import {
  type CopyInput,
  type DigestInput,
  type ListInput,
  type ObjectListing,
  type ObjectDigest,
  type ObjectHead,
  ObjectChangedError,
  ObjectMissingError,
  ObjectStorage,
  ObjectStorageError,
  ObjectTooLargeError,
  type PresignedRequest,
  type PresignGetInput,
  type PresignPutInput,
  type PutInput,
} from './object-storage.js';

interface StoredObject {
  readonly body: Uint8Array;
  readonly contentType: string | undefined;
  readonly contentEncoding: string | undefined;
  readonly lastModified: Date;
}

/** S3 returns the quoted MD5 of the bytes for a single-part object, so identical bytes share it. */
function etagOf(body: Uint8Array): string {
  return `"${createHash('md5').update(body).digest('hex')}"`;
}

/**
 * In-memory {@link ObjectStorage} for unit tests. "Uploading" is `simulateUpload`, which
 * stands in for the client's PUT to the presigned URL. Presigned URLs are fake and carry
 * the key and expiry so tests can assert on them.
 */
export class InMemoryObjectStorage extends ObjectStorage {
  private readonly objects = new Map<string, StoredObject>();

  constructor(private readonly now: () => Date = () => new Date()) {
    super();
  }

  /** `content` is the bytes, or a length for that many zero bytes. */
  simulateUpload(
    key: string,
    content: number | Uint8Array,
    contentType: string | undefined,
    options: { readonly contentEncoding?: string } = {},
  ): void {
    this.objects.set(key, {
      body: typeof content === 'number' ? new Uint8Array(content) : Uint8Array.from(content),
      contentType,
      contentEncoding: options.contentEncoding,
      lastModified: this.now(),
    });
  }

  keys(): string[] {
    return [...this.objects.keys()].sort();
  }

  read(key: string): Uint8Array | undefined {
    const found = this.objects.get(key);
    return found === undefined ? undefined : Uint8Array.from(found.body);
  }

  async *readStream(key: string): AsyncIterable<Uint8Array> {
    const found = this.objects.get(key);
    if (found === undefined) {
      throw new ObjectStorageError('readStream', {
        cause: new Error('The object does not exist.'),
      });
    }
    const piece = 64 * 1024;
    for (let start = 0; start < found.body.length; start += piece) {
      yield await Promise.resolve(found.body.subarray(start, start + piece));
    }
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
    return Promise.resolve(
      found === undefined
        ? undefined
        : {
            sizeBytes: found.body.length,
            contentType: found.contentType,
            contentEncoding: found.contentEncoding,
            etag: etagOf(found.body),
          },
    );
  }

  copy(input: CopyInput): Promise<void> {
    const source = this.objects.get(input.sourceKey);
    if (source === undefined) {
      return Promise.reject(new ObjectMissingError());
    }
    if (etagOf(source.body) !== input.expectedSourceEtag) {
      return Promise.reject(new ObjectChangedError());
    }
    this.objects.set(input.destinationKey, {
      body: source.body,
      contentType: input.contentType,
      contentEncoding: undefined,
      lastModified: this.now(),
    });
    return Promise.resolve();
  }

  digest(input: DigestInput): Promise<ObjectDigest> {
    const found = this.objects.get(input.key);
    if (found === undefined) {
      return Promise.reject(new ObjectStorageError('digest'));
    }
    if (found.body.length > input.maxBytes) {
      return Promise.reject(new ObjectTooLargeError(found.body.length, input.maxBytes));
    }
    return Promise.resolve({
      sizeBytes: found.body.length,
      sha256: createHash('sha256').update(found.body).digest('hex'),
    });
  }

  list(input: ListInput): Promise<ObjectListing> {
    const matching = [...this.objects]
      .filter(([key]) => key.startsWith(input.prefix) && key > (input.startAfter ?? ''))
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return Promise.resolve({
      objects: matching
        .slice(0, input.limit)
        .map(([key, { lastModified }]) => ({ key, lastModified })),
      truncated: matching.length > input.limit,
    });
  }

  readBytes(key: string, maxBytes: number): Promise<Uint8Array> {
    const found = this.objects.get(key);
    if (found === undefined) {
      return Promise.reject(new ObjectStorageError('readBytes'));
    }
    if (found.body.length > maxBytes) {
      return Promise.reject(new ObjectTooLargeError(found.body.length, maxBytes));
    }
    return Promise.resolve(Uint8Array.from(found.body));
  }

  put({ key, contentType, body }: PutInput): Promise<void> {
    this.simulateUpload(key, body, contentType);
    return Promise.resolve();
  }

  putPending(input: PutInput): Promise<void> {
    return this.put(input);
  }

  delete(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }
}
