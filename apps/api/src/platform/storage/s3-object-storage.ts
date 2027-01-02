import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { ObjectStorageConfig, StorageIdentity } from '../../config/index.js';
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

/** Time to connect. A slower round trip is also logged by the SDK, which does not abort it. */
const REQUEST_TIMEOUT_MS = 10_000;
/**
 * A connection with no traffic for this long is destroyed, so a silent provider cannot hold a
 * caller (and its hashing slot) for ever. It limits silence, not the length of a large copy or read.
 */
const SOCKET_IDLE_TIMEOUT_MS = 60_000;

export interface S3Timeouts {
  readonly socketIdleTimeoutMs?: number;
}

function isStatus(error: unknown, ...statuses: number[]): boolean {
  return (
    error instanceof S3ServiceException && statuses.includes(error.$metadata.httpStatusCode ?? 0)
  );
}

/** The client of one identity, with the timeouts every call to a store gets. */
export function s3Client(
  config: ObjectStorageConfig,
  identity: StorageIdentity,
  socketTimeout: number,
): S3Client {
  return new S3Client({
    region: config.region,
    ...(config.endpoint === undefined ? {} : { endpoint: config.endpoint }),
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: identity.accessKeyId, secretAccessKey: identity.secretAccessKey },
    // Default CRC32 checksums are added to presigned URLs and are rejected by several
    // S3-compatible providers; compute them only where the operation requires one.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    requestHandler: {
      requestTimeout: REQUEST_TIMEOUT_MS,
      connectionTimeout: REQUEST_TIMEOUT_MS,
      socketTimeout,
    },
    maxAttempts: 3,
  });
}

/** The SDK's request option for a caller that may give up. */
const stopOn = (signal: AbortSignal | undefined) =>
  signal === undefined ? {} : { abortSignal: signal };

/**
 * S3-compatible adapter built on the AWS SDK v3. Uses only the common subset of the S3 API
 * (PUT, GET, HEAD, COPY, DELETE and presigned URLs), so it runs unchanged against MinIO,
 * Cloudflare R2 and AWS S3.
 */
export class S3ObjectStorage extends ObjectStorage {
  private readonly client: S3Client;
  /** Signs uploads with an identity that can do nothing else. */
  private readonly uploadSigner: S3Client;
  private readonly bucket: string;

  constructor(
    config: ObjectStorageConfig,
    now: () => Date = () => new Date(),
    { socketIdleTimeoutMs = SOCKET_IDLE_TIMEOUT_MS }: S3Timeouts = {},
  ) {
    super();
    this.now = now;
    this.bucket = config.bucket;
    this.client = s3Client(config, config, socketIdleTimeoutMs);
    this.uploadSigner = s3Client(config, config.upload, socketIdleTimeoutMs);
  }

  private readonly now: () => Date;

  async presignPut(input: PresignPutInput): Promise<PresignedRequest> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: input.key,
      ContentType: input.contentType,
      ContentLength: input.sizeBytes,
    });
    const headers = {
      'content-type': input.contentType,
      'content-length': String(input.sizeBytes),
    };
    try {
      const url = await getSignedUrl(this.uploadSigner, command, {
        expiresIn: input.expiresInSeconds,
        // Sign both headers so the provider refuses a different type or length.
        signableHeaders: new Set(Object.keys(headers)),
      });
      return this.presigned(url, 'PUT', headers, input.expiresInSeconds);
    } catch (error) {
      throw new ObjectStorageError('presignPut', { cause: error });
    }
  }

  async presignGet(input: PresignGetInput): Promise<PresignedRequest> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: input.key,
      ResponseContentDisposition: input.contentDisposition,
      ResponseContentType: input.responseContentType,
    });
    try {
      const url = await getSignedUrl(this.client, command, { expiresIn: input.expiresInSeconds });
      return this.presigned(url, 'GET', {}, input.expiresInSeconds);
    } catch (error) {
      throw new ObjectStorageError('presignGet', { cause: error });
    }
  }

  async head(key: string, signal?: AbortSignal): Promise<ObjectHead | undefined> {
    try {
      const output = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
        stopOn(signal),
      );
      if (output.ContentLength === undefined || output.ETag === undefined) {
        throw new Error('The provider omitted ContentLength or ETag from a HEAD response.');
      }
      return {
        sizeBytes: output.ContentLength,
        contentType: output.ContentType,
        contentEncoding: output.ContentEncoding,
        etag: output.ETag,
      };
    } catch (error) {
      if (isStatus(error, 404)) {
        return undefined;
      }
      throw new ObjectStorageError('head', { cause: error });
    }
  }

  async copy(input: CopyInput): Promise<void> {
    try {
      await this.client.send(
        new CopyObjectCommand({
          Bucket: this.bucket,
          Key: input.destinationKey,
          // Keys here are server-generated UUID paths, so no URL-encoding surprises.
          CopySource: `${this.bucket}/${input.sourceKey}`,
          CopySourceIfMatch: input.expectedSourceEtag,
          MetadataDirective: 'REPLACE',
          ContentType: input.contentType,
        }),
      );
    } catch (error) {
      // A 404 can also mean a missing bucket, which must stay a storage failure.
      if (error instanceof S3ServiceException && error.name === 'NoSuchKey') {
        throw new ObjectMissingError({ cause: error });
      }
      if (isStatus(error, 412)) {
        throw new ObjectChangedError({ cause: error });
      }
      throw new ObjectStorageError('copy', { cause: error });
    }
  }

  async digest(input: DigestInput): Promise<ObjectDigest> {
    const deadline = new AbortController();
    const timer = setTimeout(() => {
      deadline.abort(new Error('Reading the object exceeded its time limit.'));
    }, input.timeoutMs);
    try {
      const output = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: input.key }),
        { abortSignal: deadline.signal },
      );
      if (!(output.Body instanceof Readable)) {
        throw new Error('The provider returned no readable body.');
      }
      const hash = createHash('sha256');
      let sizeBytes = 0;
      // The abort signal also ends a body that stalls (pinned by the adapter's tests), and leaving
      // the loop early destroys the stream, which releases the connection.
      for await (const chunk of output.Body as AsyncIterable<Buffer>) {
        sizeBytes += chunk.length;
        if (sizeBytes > input.maxBytes) {
          throw new ObjectTooLargeError(sizeBytes, input.maxBytes);
        }
        hash.update(chunk);
      }
      if (sizeBytes !== output.ContentLength) {
        throw new Error('The object body ended before its declared length.');
      }
      return { sizeBytes, sha256: hash.digest('hex') };
    } catch (error) {
      if (error instanceof ObjectTooLargeError) {
        throw error;
      }
      throw new ObjectStorageError('digest', { cause: error });
    } finally {
      clearTimeout(timer);
    }
  }

  async *readStream(key: string, signal?: AbortSignal): AsyncIterable<Uint8Array> {
    try {
      const output = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
        stopOn(signal),
      );
      if (!(output.Body instanceof Readable)) {
        throw new Error('The provider returned no readable body.');
      }
      let sizeBytes = 0;
      // Leaving the loop early destroys the stream, which releases the connection.
      for await (const chunk of output.Body as AsyncIterable<Buffer>) {
        sizeBytes += chunk.length;
        yield chunk;
      }
      if (sizeBytes !== output.ContentLength) {
        throw new Error('The object body ended before its declared length.');
      }
    } catch (error) {
      throw new ObjectStorageError('readStream', { cause: error });
    }
  }

  async list(input: ListInput): Promise<ObjectListing> {
    try {
      const output = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: input.prefix,
          StartAfter: input.startAfter,
          MaxKeys: input.limit,
        }),
      );
      return {
        objects: (output.Contents ?? []).map(({ Key, LastModified }) => {
          if (Key === undefined || LastModified === undefined) {
            throw new Error('The provider omitted Key or LastModified from a listing.');
          }
          return { key: Key, lastModified: LastModified };
        }),
        truncated: output.IsTruncated === true,
      };
    } catch (error) {
      throw new ObjectStorageError('list', { cause: error });
    }
  }

  async readBytes(key: string, maxBytes: number, signal?: AbortSignal): Promise<Uint8Array> {
    // Size first, so an oversized object is refused without downloading it.
    const head = await this.head(key, signal);
    if (head === undefined) {
      throw new ObjectStorageError('readBytes', { cause: new Error('The object does not exist.') });
    }
    if (head.sizeBytes > maxBytes) {
      throw new ObjectTooLargeError(head.sizeBytes, maxBytes);
    }
    try {
      const output = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key, IfMatch: head.etag }),
        stopOn(signal),
      );
      if (output.Body === undefined) {
        throw new Error('The provider returned no body.');
      }
      return await output.Body.transformToByteArray();
    } catch (error) {
      throw new ObjectStorageError('readBytes', { cause: error });
    }
  }

  put = (input: PutInput) => this.write('put', this.client, input);
  putPending = (input: PutInput) => this.write('putPending', this.uploadSigner, input);

  private async write(operation: string, client: S3Client, input: PutInput): Promise<void> {
    const { key, contentType, body, signal } = input;
    try {
      await client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
        }),
        stopOn(signal),
      );
    } catch (error) {
      throw new ObjectStorageError(operation, { cause: error });
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (error) {
      throw new ObjectStorageError('delete', { cause: error });
    }
  }

  private presigned(
    url: string,
    method: 'GET' | 'PUT',
    headers: Readonly<Record<string, string>>,
    expiresInSeconds: number,
  ): PresignedRequest {
    return {
      url,
      method,
      headers,
      expiresAt: new Date(this.now().getTime() + expiresInSeconds * 1000),
    };
  }
}
