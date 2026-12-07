import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { POSTGRES_IMAGE } from './postgres-image.js';
import { createPoolShutdownGuard } from './pool-shutdown.js';

/** Keep both images in sync with infra/docker/docker-compose.yml. */
const VALKEY_IMAGE = 'valkey/valkey:9.2.1-alpine';
const VALKEY_PORT = 6379;
const ROLES_SCRIPT = fileURLToPath(
  new URL('../../../../infra/docker/postgres/init/01-roles.sql', import.meta.url),
);
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** The dev passwords 01-roles.sql sets; the integration tests run that same script. */
export const DEV_PASSWORDS = {
  pm_migrator: 'pm_migrator_dev',
  pm_app: 'pm_app_dev',
  pm_relay: 'pm_relay_dev',
  pm_attachment_sweeper: 'pm_attachment_sweeper_dev',
} as const;
export type DevRole = keyof typeof DEV_PASSWORDS;

export interface PostgresFixture {
  /** Connection string for one of the real roles. */
  urlFor(role: DevRole): string;
  /** Container superuser: provisioning and fixtures. Superusers bypass RLS even when it is forced. */
  readonly adminPool: pg.Pool;
  stop(): Promise<void>;
}

/** Starts Postgres with the real role bootstrap script and applies every migration as `pm_migrator`. */
export async function startPostgres(): Promise<PostgresFixture> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase('pm')
    .withCopyFilesToContainer([
      { source: ROLES_SCRIPT, target: '/docker-entrypoint-initdb.d/01-roles.sql' },
    ])
    .start();
  const urlFor = (role: DevRole): string =>
    `postgres://${role}:${DEV_PASSWORDS[role]}@${container.getHost()}:${String(container.getPort())}/${container.getDatabase()}`;
  const shutdown = createPoolShutdownGuard();
  const ownerPool = shutdown.watch(
    new pg.Pool({ connectionString: urlFor('pm_migrator'), max: 2 }),
  );
  try {
    await migrate(drizzle(ownerPool), { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await ownerPool.end();
  }
  const adminPool = shutdown.watch(
    new pg.Pool({ connectionString: container.getConnectionUri(), max: 4 }),
  );
  return {
    urlFor,
    adminPool,
    stop: async () => {
      shutdown.beginShutdown();
      await adminPool.end();
      await container.stop();
    },
  };
}

export interface ValkeyFixture {
  readonly url: string;
  stop(): Promise<void>;
}

export interface ValkeyOptions {
  /** `maxmemory-policy`; BullMQ requires `noeviction`. */
  readonly policy?: string;
  /** `maxmemory`, for example `64mb`; `0` means no limit. */
  readonly maxmemory?: string;
}

/** Starts a Valkey server with the settings BullMQ needs unless a test overrides them. */
export async function startValkey(options: ValkeyOptions = {}): Promise<ValkeyFixture> {
  const container: StartedTestContainer = await new GenericContainer(VALKEY_IMAGE)
    .withExposedPorts(VALKEY_PORT)
    .withCommand([
      'valkey-server',
      '--maxmemory',
      options.maxmemory ?? '64mb',
      '--maxmemory-policy',
      options.policy ?? 'noeviction',
    ])
    .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
    .start();
  return {
    url: `redis://${container.getHost()}:${String(container.getMappedPort(VALKEY_PORT))}`,
    stop: async () => {
      await container.stop();
    },
  };
}
