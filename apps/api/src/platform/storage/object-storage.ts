/**
 * Provider-neutral object storage (ADR-0007). Domain code depends on this port only; every
 * provider difference (MinIO, Cloudflare R2, AWS S3) is a configuration value in the adapter.
 * Keys are opaque strings chosen by the caller: this layer never derives one from user input.
 */

/** A request the client performs itself against the storage provider. */
export interface PresignedRequest {
  readonly url: string;
  readonly method: 'GET' | 'PUT';
  /** Headers the client MUST send unchanged; they are part of the signature. */
  readonly headers: Readonly<Record<string, string>>;
  readonly expiresAt: Date;
}

export interface PresignPutInput {
  readonly key: string;
  readonly contentType: string;
  /** Exact byte length. It is signed, so the provider refuses any other length. */
  readonly sizeBytes: number;
  readonly expiresInSeconds: number;
}

export interface PresignGetInput {
  readonly key: string;
  readonly expiresInSeconds: number;
  /** Complete `Content-Disposition` header value the provider will return with the object. */
  readonly contentDisposition: string;
  /** Forces the response type, so a stored type can never make a browser render the file. */
  readonly responseContentType: string;
}

export interface ObjectHead {
  readonly sizeBytes: number;
  readonly contentType: string | undefined;
  /** The stored `Content-Encoding`, which the provider would replay on every download. */
  readonly contentEncoding: string | undefined;
  /** Opaque version tag; pass it to `copy` to copy exactly the bytes that were inspected. */
  readonly etag: string;
}

export interface CopyInput {
  readonly sourceKey: string;
  readonly destinationKey: string;
  /** Fails with {@link ObjectChangedError} unless the source still has this etag. */
  readonly expectedSourceEtag: string;
  /** The only metadata the destination gets. Nothing the uploader attached is carried over. */
  readonly contentType: string;
}

export interface DigestInput {
  readonly key: string;
  /** Reading stops with {@link ObjectTooLargeError} once the object exceeds this. */
  readonly maxBytes: number;
  /** Upper bound for the whole read, not for one idle period. */
  readonly timeoutMs: number;
}

export interface ObjectDigest {
  readonly sizeBytes: number;
  /** Lowercase hex SHA-256 of the stored bytes. */
  readonly sha256: string;
}

export interface PutInput {
  readonly key: string;
  readonly contentType: string;
  readonly body: Uint8Array;
  /** Stops the call, for a caller that has given up on it. */
  readonly signal?: AbortSignal;
}

export interface ListInput {
  readonly prefix: string;
  /** Returns only keys that sort after this one. */
  readonly startAfter?: string | undefined;
  readonly limit: number;
}

export interface ObjectListing {
  /** In key order. */
  readonly objects: readonly { readonly key: string; readonly lastModified: Date }[];
  /** True when more keys under the prefix follow these. */
  readonly truncated: boolean;
}

export abstract class ObjectStorage {
  /** For housekeeping only: at most `limit` (never more than 1,000) keys under `prefix`. */
  abstract list(input: ListInput): Promise<ObjectListing>;
  abstract presignPut(input: PresignPutInput): Promise<PresignedRequest>;
  abstract presignGet(input: PresignGetInput): Promise<PresignedRequest>;
  /** `undefined` when the object does not exist. Any other failure throws {@link ObjectStorageError}. */
  abstract head(key: string): Promise<ObjectHead | undefined>;
  /**
   * Server-side copy that replaces all metadata with `contentType`. It OVERWRITES an existing
   * destination (S3 semantics), so a caller that must not overwrite passes a fresh random key.
   * A missing source throws {@link ObjectMissingError}.
   */
  abstract copy(input: CopyInput): Promise<void>;
  /** Streams the stored bytes through SHA-256 in bounded memory. */
  abstract digest(input: DigestInput): Promise<ObjectDigest>;
  /**
   * The stored bytes piece by piece, in bounded memory, for a reader that passes them on. Failures,
   * a body that ends before its declared length included, throw {@link ObjectStorageError}.
   */
  abstract readStream(key: string, signal?: AbortSignal): AsyncIterable<Uint8Array>;
  /** Idempotent: deleting a missing object succeeds. */
  abstract delete(key: string): Promise<void>;
  /**
   * Stores bytes this process made itself; an upload goes through {@link presignPut}. It
   * OVERWRITES, so a job that runs again writes the same object.
   */
  abstract put(input: PutInput): Promise<void>;
  /**
   * Stores bytes under a `pending/` key with the upload identity, the only one whose policy may
   * write there (`infra/storage/upload-policy.json`). For a copy that only a scanner reads.
   */
  abstract putPending(input: PutInput): Promise<void>;
  /**
   * The whole object, for in-process scanning. Refuses an object larger than `maxBytes` with
   * {@link ObjectTooLargeError} before reading it, so one big file cannot exhaust memory.
   * A missing object throws {@link ObjectStorageError}.
   */
  abstract readBytes(
    key: string,
    maxBytes: number,
    /** Stops the download, for a caller that has given up on it. */
    signal?: AbortSignal,
  ): Promise<Uint8Array>;
}

/** The provider failed or could not be reached. `cause` carries the SDK error (never logged to clients). */
export class ObjectStorageError extends Error {
  readonly operation: string;

  constructor(operation: string, options?: { readonly cause?: unknown }) {
    super(`Object storage operation "${operation}" failed.`, options);
    this.name = 'ObjectStorageError';
    this.operation = operation;
  }
}

/** The object is larger than the caller is willing to read into memory. */
export class ObjectTooLargeError extends Error {
  readonly sizeBytes: number;

  constructor(sizeBytes: number, maxBytes: number) {
    super(`The object has ${String(sizeBytes)} bytes, above the limit of ${String(maxBytes)}.`);
    this.name = 'ObjectTooLargeError';
    this.sizeBytes = sizeBytes;
  }
}

/** The object changed (or vanished) between inspection and copy. */
export class ObjectChangedError extends Error {
  constructor(options?: { readonly cause?: unknown }) {
    super('The object changed after it was inspected.', options);
    this.name = 'ObjectChangedError';
  }
}

/** The object to copy does not exist. */
export class ObjectMissingError extends ObjectChangedError {
  constructor(options?: { readonly cause?: unknown }) {
    super(options);
    this.name = 'ObjectMissingError';
    this.message = 'The object does not exist.';
  }
}
