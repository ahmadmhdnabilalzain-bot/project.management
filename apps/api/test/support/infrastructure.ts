import { setTimeout } from 'node:timers/promises';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { POSTGRES_IMAGE } from './postgres-image.js';
import { perDatabaseStatements, POSTGRES_INIT_FILES } from './postgres-init-scripts.js';
import { createPoolShutdownGuard } from './pool-shutdown.js';
import { applyAllMigrations } from './apply-migrations.js';

/**
 * Keep in step with infra/docker/docker-compose.yml: scripts/check_image_pins.py (make governance)
 * fails when this differs from the dev stack's Valkey, tag or digest.
 */
const VALKEY_IMAGE =
  'valkey/valkey:9.2.2-alpine@sha256:63acba13b60aa26caba528dd1db935fc635607daf043cd49f76162187059784c';
const VALKEY_PORT = 6379;
/** Names the fixture's own connections, so that they are told apart from a test's. */
const ADMIN = 'test-admin';
/** The dev passwords 01-roles.sql sets; the integration tests run that same script. */
export const DEV_PASSWORDS = {
  pm_migrator: 'pm_migrator_dev',
  pm_app: 'pm_app_dev',
  pm_timer: 'pm_timer_dev',
  pm_auditor: 'pm_auditor_dev',
  pm_relay: 'pm_relay_dev',
  pm_attachment_sweeper: 'pm_attachment_sweeper_dev',
} as const;
export type DevRole = keyof typeof DEV_PASSWORDS;

export interface PostgresFixture {
  /** Connection string for one of the real roles. */
  urlFor(role: DevRole): string;
  /** Container superuser: provisioning and fixtures. Superusers bypass RLS even when it is forced. */
  readonly adminPool: pg.Pool;
  /** Runs a client program (pg_dump, pg_restore) inside the database's container. */
  run(command: string[]): Promise<void>;
  stop(): Promise<void>;
}

/**
 * A real database gets the area schemas from the init scripts. A database a test creates later is
 * copied from `template1`, so the same statements go there once. The connection is closed again:
 * PostgreSQL refuses to copy a template that is in use.
 */
export async function prepareTemplateDatabase(superuserUri: string): Promise<void> {
  const url = new URL(superuserUri);
  url.pathname = '/template1';
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    await client.query(perDatabaseStatements().join('\n'));
  } finally {
    await client.end();
  }
}

/**
 * Waits until the server has let go of every connection a test has ended. `pool.end()` resolves
 * before that, and a server stopped in between sends the connection FATAL 57P01, which fails the
 * run as an uncaught error. A connection that a test left open is waited for no longer than
 * `limitMs`.
 */
async function otherClientsGone(admin: pg.Pool, limitMs = 2000): Promise<void> {
  const until = Date.now() + limitMs;
  const isBusy = async (): Promise<boolean> => {
    const { rows } = await admin.query<{ busy: boolean }>(
      `select exists (select from pg_stat_activity
         where backend_type = 'client backend' and pid <> pg_backend_pid()
           and application_name <> $1) as busy`,
      [ADMIN],
    );
    return rows[0]?.busy === true;
  };
  while ((await isBusy()) && Date.now() < until) await setTimeout(20);
}

/** Starts Postgres with the real role bootstrap script and applies every migration as `pm_migrator`. */
export async function startPostgres(): Promise<PostgresFixture> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase('pm')
    .withCopyFilesToContainer([...POSTGRES_INIT_FILES])
    .start();
  const urlFor = (role: DevRole): string =>
    `postgres://${role}:${DEV_PASSWORDS[role]}@${container.getHost()}:${String(container.getPort())}/${container.getDatabase()}`;
  await prepareTemplateDatabase(container.getConnectionUri());
  const shutdown = createPoolShutdownGuard();
  const ownerPool = shutdown.watch(
    new pg.Pool({ connectionString: urlFor('pm_migrator'), max: 2 }),
  );
  try {
    await applyAllMigrations(ownerPool);
  } finally {
    await ownerPool.end();
  }
  const adminPool = shutdown.watch(
    new pg.Pool({
      connectionString: container.getConnectionUri(),
      max: 4,
      application_name: ADMIN,
    }),
  );
  return {
    urlFor,
    adminPool,
    run: async (command) => {
      const { exitCode, output } = await container.exec(command, {
        env: { PGUSER: container.getUsername() },
      });
      if (exitCode !== 0) {
        throw new Error(`${String(command[0])} failed: ${output}`);
      }
    },
    stop: async () => {
      await otherClientsGone(adminPool);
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
