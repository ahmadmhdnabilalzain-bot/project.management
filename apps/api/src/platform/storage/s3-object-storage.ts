import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { ObjectStorageConfig } from '../../config/index.js';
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

/** Upper bound for one provider round trip; presigning is local and needs none. */
const REQUEST_TIMEOUT_MS = 10_000;

function isStatus(error: unknown, ...statuses: number[]): boolean {
  return (
    error instanceof S3ServiceException && statuses.includes(error.$metadata.httpStatusCode ?? 0)
  );
}

/**
 * S3-compatible adapter built on the AWS SDK v3. Uses only the common subset of the S3 API
 * (PUT, GET, HEAD, COPY, DELETE and presigned URLs), so it runs unchanged against MinIO,
 * Cloudflare R2 and AWS S3.
 */
export class S3ObjectStorage extends ObjectStorage {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: ObjectStorageConfig, now: () => Date = () => new Date()) {
    super();
    this.now = now;
    this.bucket = config.bucket;
    this.client = new S3Client({
      region: config.region,
      ...(config.endpoint === undefined ? {} : { endpoint: config.endpoint }),
      forcePathStyle: config.forcePathStyle,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      // Default CRC32 checksums are added to presigned URLs and are rejected by several
      // S3-compatible providers; compute them only where the operation requires one.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      requestHandler: { requestTimeout: REQUEST_TIMEOUT_MS, connectionTimeout: REQUEST_TIMEOUT_MS },
      maxAttempts: 3,
    });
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
      const url = await getSignedUrl(this.client, command, {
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

  async head(key: string): Promise<ObjectHead | undefined> {
    try {
      const output = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (output.ContentLength === undefined || output.ETag === undefined) {
        throw new Error('The provider omitted ContentLength or ETag from a HEAD response.');
      }
      return {
        sizeBytes: output.ContentLength,
        contentType: output.ContentType,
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
          MetadataDirective: 'COPY',
        }),
      );
    } catch (error) {
      if (isStatus(error, 404, 412)) {
        throw new ObjectChangedError({ cause: error });
      }
      throw new ObjectStorageError('copy', { cause: error });
    }
  }

  async readBytes(key: string, maxBytes: number): Promise<Uint8Array> {
    // Size first, so an oversized object is refused without downloading it.
    const head = await this.head(key);
    if (head === undefined) {
      throw new ObjectStorageError('readBytes', { cause: new Error('The object does not exist.') });
    }
    if (head.sizeBytes > maxBytes) {
      throw new ObjectTooLargeError(head.sizeBytes, maxBytes);
    }
    try {
      const output = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key, IfMatch: head.etag }),
      );
      if (output.Body === undefined) {
        throw new Error('The provider returned no body.');
      }
      return await output.Body.transformToByteArray();
    } catch (error) {
      throw new ObjectStorageError('readBytes', { cause: error });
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
