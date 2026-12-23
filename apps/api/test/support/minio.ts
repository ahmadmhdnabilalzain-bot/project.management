import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CreateBucketCommand,
  PutBucketLifecycleConfigurationCommand,
  type BucketLifecycleConfiguration,
  S3Client,
} from '@aws-sdk/client-s3';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import type { ObjectStorageConfig } from '../../src/config/index.js';

/** Keep in sync with infra/docker/docker-compose.yml. */
const MINIO_IMAGE = 'pgsty/minio:RELEASE.2026-08-04T00-00-00Z';

const PORT = 9000;
const ID_BYTES = 6;
const KEY_BYTES = 18;
const COMMAND_WORDS_IN_ERRORS = 3;

/** The policies and lifecycle rule deployments use; the tests apply these very files. */
const SHIPPED = resolve(import.meta.dirname, '../../../../infra/storage');
const shipped = (file: string, bucket: string): string =>
  readFileSync(resolve(SHIPPED, file), 'utf8').replaceAll('__BUCKET__', bucket);

export interface Identity {
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

export interface MinioFixture {
  /** What the application gets: a restricted API identity and a write-only upload identity. */
  readonly config: ObjectStorageConfig;
  /** An administrator's SDK client, for what the application deliberately cannot do. */
  readonly client: S3Client;
  /** The worker's identity: it may only list and delete. */
  readonly sweeper: Identity;
  /** The worker's document jobs: they read stored files and write under `stored/`. */
  readonly documents: Identity;
  /** A bucket with object lock, and the audit verification's identity for it. */
  readonly anchors: ObjectStorageConfig;
  /**
   * The same store with uploads signed by an administrator, standing in for a provider that
   * cannot restrict an identity: the content checks must hold there too.
   */
  readonly unrestricted: ObjectStorageConfig;
  /** An SDK client signed in as one of the application's identities. */
  clientFor(identity: Identity): S3Client;
  stop(): Promise<void>;
}

/** Credentials are random per run; nothing here is a secret. */
const identity = (prefix: string): Identity => ({
  accessKeyId: `${prefix}${randomBytes(ID_BYTES).toString('hex')}`,
  secretAccessKey: randomBytes(KEY_BYTES).toString('hex'),
});

async function mc(container: StartedTestContainer, ...args: string[]): Promise<void> {
  const result = await container.exec(['mc', ...args]);
  if (result.exitCode !== 0) {
    throw new Error(
      `mc ${args.slice(0, COMMAND_WORDS_IN_ERRORS).join(' ')} failed: ${result.output}`,
    );
  }
}

/** Creates one application user and gives it the shipped policy of that name. */
async function addUser(
  container: StartedTestContainer,
  name: 'api' | 'upload' | 'sweep' | 'document' | 'anchor',
  who: Identity,
): Promise<void> {
  await mc(container, 'admin', 'user', 'add', 'it', who.accessKeyId, who.secretAccessKey);
  await mc(container, 'admin', 'policy', 'create', 'it', `pm-${name}`, `/tmp/${name}-policy.json`);
  await mc(container, 'admin', 'policy', 'attach', 'it', `pm-${name}`, '--user', who.accessKeyId);
}

/** Starts MinIO with one empty bucket, the shipped policies and the shipped lifecycle rule. */
export async function startMinio(bucket = 'pm-test-files'): Promise<MinioFixture> {
  const root = identity('root');
  const api = identity('api');
  const upload = identity('upload');
  const sweeper = identity('sweep');
  const documents = identity('jobs');
  const anchoring = identity('anchor');
  const anchorBucket = `${bucket}-anchors`;
  const container = await new GenericContainer(MINIO_IMAGE)
    .withEnvironment({
      MINIO_ROOT_USER: root.accessKeyId,
      MINIO_ROOT_PASSWORD: root.secretAccessKey,
    })
    .withCommand(['server', '/data'])
    .withCopyContentToContainer([
      { content: shipped('api-policy.json', bucket), target: '/tmp/api-policy.json' },
      { content: shipped('upload-policy.json', bucket), target: '/tmp/upload-policy.json' },
      { content: shipped('sweep-policy.json', bucket), target: '/tmp/sweep-policy.json' },
      { content: shipped('document-policy.json', bucket), target: '/tmp/document-policy.json' },
      { content: shipped('anchor-policy.json', anchorBucket), target: '/tmp/anchor-policy.json' },
    ])
    .withExposedPorts(PORT)
    .withWaitStrategy(Wait.forHttp('/minio/health/live', PORT))
    .start();
  const endpoint = `http://${container.getHost()}:${String(container.getMappedPort(PORT))}`;
  const clientFor = (who: Identity): S3Client =>
    new S3Client({
      region: 'us-east-1',
      endpoint,
      forcePathStyle: true,
      credentials: { ...who },
    });

  const client = clientFor(root);
  await client.send(new CreateBucketCommand({ Bucket: bucket }));
  await client.send(
    new CreateBucketCommand({ Bucket: anchorBucket, ObjectLockEnabledForBucket: true }),
  );
  await client.send(
    new PutBucketLifecycleConfigurationCommand({
      Bucket: bucket,
      LifecycleConfiguration: JSON.parse(
        shipped('lifecycle.json', bucket),
      ) as BucketLifecycleConfiguration,
    }),
  );
  await mc(
    container,
    'alias',
    'set',
    'it',
    `http://localhost:${String(PORT)}`,
    root.accessKeyId,
    root.secretAccessKey,
  );
  await addUser(container, 'api', api);
  await addUser(container, 'upload', upload);
  await addUser(container, 'sweep', sweeper);
  await addUser(container, 'document', documents);
  await addUser(container, 'anchor', anchoring);

  return {
    config: {
      endpoint,
      region: 'us-east-1',
      bucket,
      forcePathStyle: true,
      ...api,
      upload,
    },
    sweeper,
    documents,
    anchors: {
      endpoint,
      region: 'us-east-1',
      bucket: anchorBucket,
      forcePathStyle: true,
      ...anchoring,
      upload: anchoring,
    },
    unrestricted: {
      endpoint,
      region: 'us-east-1',
      bucket,
      forcePathStyle: true,
      ...api,
      upload: root,
    },
    client,
    clientFor,
    stop: async () => {
      client.destroy();
      await container.stop();
    },
  };
}
