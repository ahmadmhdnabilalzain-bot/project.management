import { randomBytes } from 'node:crypto';
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import type { ObjectStorageConfig } from '../../src/config/index.js';

/** Keep in sync with infra/docker/docker-compose.yml. */
const MINIO_IMAGE = 'pgsty/minio:RELEASE.2026-08-04T00-00-00Z';
const MINIO_PORT = 9000;
const REGION = 'us-east-1';

export interface MinioFixture {
  /** Connection settings for the adapter under test: path-style, random credentials, one bucket. */
  readonly config: ObjectStorageConfig;
  stop(): Promise<void>;
}

/**
 * Starts a real S3-compatible server (MinIO) with a fresh bucket. Credentials are random per run;
 * nothing here is a real secret.
 */
export async function startMinio(bucket: string): Promise<MinioFixture> {
  const accessKeyId = `test${randomBytes(6).toString('hex')}`;
  const secretAccessKey = randomBytes(18).toString('hex');
  const container: StartedTestContainer = await new GenericContainer(MINIO_IMAGE)
    .withEnvironment({ MINIO_ROOT_USER: accessKeyId, MINIO_ROOT_PASSWORD: secretAccessKey })
    .withCommand(['server', '/data'])
    .withExposedPorts(MINIO_PORT)
    .withWaitStrategy(Wait.forHttp('/minio/health/live', MINIO_PORT))
    .start();
  const endpoint = `http://${container.getHost()}:${String(container.getMappedPort(MINIO_PORT))}`;
  const config: ObjectStorageConfig = {
    endpoint,
    region: REGION,
    bucket,
    forcePathStyle: true,
    accessKeyId,
    secretAccessKey,
  };
  await new S3Client({
    region: config.region,
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  }).send(new CreateBucketCommand({ Bucket: bucket }));
  return { config, stop: () => container.stop().then(() => undefined) };
}
