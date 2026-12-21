import { randomBytes } from 'node:crypto';
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { GenericContainer, Wait } from 'testcontainers';
import type { ObjectStorageConfig } from '../../src/config/index.js';

/** Keep in sync with infra/docker/docker-compose.yml. */
const MINIO_IMAGE = 'pgsty/minio:RELEASE.2026-08-04T00-00-00Z';

export interface MinioFixture {
  readonly config: ObjectStorageConfig;
  /** A plain SDK client, for what the application's port deliberately cannot do. */
  readonly client: S3Client;
  stop(): Promise<void>;
}

/** Starts MinIO with one empty bucket. Credentials are random per run; nothing here is a secret. */
export async function startMinio(): Promise<MinioFixture> {
  const accessKeyId = `test${randomBytes(6).toString('hex')}`;
  const secretAccessKey = randomBytes(18).toString('hex');
  const container = await new GenericContainer(MINIO_IMAGE)
    .withEnvironment({ MINIO_ROOT_USER: accessKeyId, MINIO_ROOT_PASSWORD: secretAccessKey })
    .withCommand(['server', '/data'])
    .withExposedPorts(9000)
    .withWaitStrategy(Wait.forHttp('/minio/health/live', 9000))
    .start();
  const config: ObjectStorageConfig = {
    endpoint: `http://${container.getHost()}:${String(container.getMappedPort(9000))}`,
    region: 'us-east-1',
    bucket: 'pm-test-files',
    forcePathStyle: true,
    accessKeyId,
    secretAccessKey,
  };
  const client = new S3Client({
    region: config.region,
    endpoint: config.endpoint ?? '',
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });
  await client.send(new CreateBucketCommand({ Bucket: config.bucket }));
  return {
    config,
    client,
    stop: async () => {
      client.destroy();
      await container.stop();
    },
  };
}
