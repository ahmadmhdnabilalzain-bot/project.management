import { randomUUID } from 'node:crypto';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { verifyChain } from '../../src/platform/audit/chain-verifier.js';
import { createPool } from '../../src/platform/database/create-pool.js';
import { Database } from '../../src/platform/database/database.js';
import { POSTGRES_IMAGE } from './postgres-image.js';
import { POSTGRES_INIT_FILES } from './postgres-init-scripts.js';
import { createPoolShutdownGuard } from './pool-shutdown.js';
import { applyAllMigrations } from './apply-migrations.js';

const POOL_SIZE = 10;

/**
 * A real Postgres with every migration applied, for the audit-log integration
 * tests. Each test file starts its own, so the files can run in parallel and
 * share no rows.
 */
export interface AuditHarness {
  readonly ownerPool: pg.Pool;
  /** Container superuser: bypasses RLS and can tamper, as a privileged operator could. */
  readonly adminPool: pg.Pool;
  /** The runtime role `pm_app`. */
  readonly database: Database;
  /** The role `pm_auditor`: what the daily verification and `audit:verify` connect as. */
  readonly auditor: Database;
  readonly auditorUrl: string;
  readonly writer: AuditWriter;
  appendEvents(tenantId: string, count: number): Promise<void>;
  verify(tenantId: string, fromSeq?: number): ReturnType<typeof verifyChain>;
  /**
   * What a privileged operator (or the retention-purge migration) has to do: disable the
   * append-only trigger, change rows, enable it again, all in one transaction. A plain
   * superuser UPDATE is refused (see the privileges tests).
   */
  tamper(statements: readonly (readonly [string, unknown[]])[]): Promise<void>;
  stop(): Promise<void>;
}

export const userEvent = (action = 'document.approve') => ({
  actorType: 'user' as const,
  actorId: randomUUID(),
  action,
  recordType: 'document',
  recordId: randomUUID(),
  ip: '203.0.113.7',
  deviceId: 'dev_01',
  appVersion: '1.4.2',
  before: { status: 'draft' },
  after: { status: 'approved' },
});

// Drizzle wraps driver errors in a DrizzleQueryError; the Postgres message is its `cause`.
export async function failureMessage(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt;
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    return cause instanceof Error ? cause.message : String(error);
  }
  throw new Error('expected the statement to fail');
}

export async function startAuditHarness(): Promise<AuditHarness> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase('pm')
    .withCopyFilesToContainer([...POSTGRES_INIT_FILES])
    .start();
  const urlFor = (role: string, password: string): string =>
    `postgres://${role}:${password}@${container.getHost()}:${String(container.getPort())}/${container.getDatabase()}`;
  const shutdown = createPoolShutdownGuard();
  const ownerPool = shutdown.watch(
    new pg.Pool({
      connectionString: urlFor('pm_migrator', 'pm_migrator_dev'),
      max: 2,
    }),
  );
  await applyAllMigrations(ownerPool);
  const adminPool = shutdown.watch(
    new pg.Pool({ connectionString: container.getConnectionUri(), max: 2 }),
  );
  const login = (url: string): Database =>
    new Database(
      createPool(
        { url, poolMax: POOL_SIZE, connectTimeoutMs: 5_000, statementTimeoutMs: 20_000 },
        shutdown.onIdleClientError,
      ),
      20_000,
    );
  const database = login(urlFor('pm_app', 'pm_app_dev'));
  const auditorUrl = urlFor('pm_auditor', 'pm_auditor_dev');
  const auditor = login(auditorUrl);
  const writer = new AuditWriter();

  return {
    ownerPool,
    adminPool,
    database,
    auditor,
    auditorUrl,
    writer,
    appendEvents: (tenantId, count) =>
      database.withTenant(tenantId, async (tx) => {
        for (let index = 0; index < count; index += 1) {
          await writer.record(tx, userEvent());
        }
      }),
    verify: (tenantId, fromSeq) =>
      database.withTenant(tenantId, (tx) =>
        verifyChain(tx, tenantId, fromSeq === undefined ? {} : { fromSeq }),
      ),
    async tamper(statements) {
      const client = await adminPool.connect();
      try {
        await client.query('begin');
        await client.query('alter table audit_event disable trigger audit_event_no_update_delete');
        await statements.reduce(
          (previous, [text, values]) =>
            previous.then(() => client.query(text, values)).then(() => undefined),
          Promise.resolve(),
        );
        await client.query(
          'alter table audit_event enable always trigger audit_event_no_update_delete',
        );
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw error;
      } finally {
        client.release();
      }
    },
    async stop() {
      shutdown.beginShutdown();
      await database.onApplicationShutdown();
      await auditor.onApplicationShutdown();
      await ownerPool.end();
      await adminPool.end();
      await container.stop();
    },
  };
}
