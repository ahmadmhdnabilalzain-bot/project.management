import { type RelationalSchemaConfig, sql, type TablesRelationalConfig } from 'drizzle-orm';
import { drizzle, NodePgSession, NodePgTransaction } from 'drizzle-orm/node-postgres';
import { PgDialect, type PgTransactionConfig } from 'drizzle-orm/pg-core';
import type pg from 'pg';
import * as tables from './schema/index.js';
import type { AppDatabase, TenantTransaction } from './transaction-types.js';

/** What the runner needs to report; a `pino` logger and nestjs-pino's `PinoLogger` satisfy it. */
export interface TransactionLogger {
  warn(object: Record<string, unknown>, message: string): void;
  error(object: Record<string, unknown>, message: string): void;
}

/** A query was sent through a transaction that had already committed or rolled back. */
export class TransactionClosedError extends Error {
  readonly code = 'TRANSACTION_CLOSED';

  constructor() {
    super('The transaction has ended: a query sent through it was not run.');
    this.name = 'TransactionClosedError';
  }
}

/** A statement the server or driver refused: the error, and the SQL text with placeholders. */
interface FailedStatement {
  readonly error: unknown;
  readonly query: string | undefined;
}

/**
 * PostgreSQL answered COMMIT with a rollback, so nothing was saved: the callback caught a failed
 * statement and carried on. To tolerate a failing statement, run it in a savepoint
 * (`tx.transaction`), or catch the error outside the transaction.
 */
export class TransactionRolledBackError extends Error {
  readonly code = 'TRANSACTION_ROLLED_BACK';
  /** For the log only. Parameter values are never part of it. */
  readonly query: string | undefined;

  constructor(failed?: FailedStatement) {
    super(
      'Nothing was committed: a statement in the transaction had failed.',
      failed === undefined ? undefined : { cause: failed.error },
    );
    this.name = 'TransactionRolledBackError';
    this.query = failed?.query;
  }
}

/** The message `pg` gives a query that outlives `query_timeout`; it carries no code. */
const READ_TIMEOUT_MESSAGE = 'Query read timeout';

/**
 * True when the database gave up on a statement: cancelled by `statement_timeout` (SQLSTATE
 * 57014), or unanswered within the driver's own read timeout.
 */
export function isStatementTimeout(error: unknown): boolean {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if (cause.message === READ_TIMEOUT_MESSAGE) return true;
    if ((cause as { code?: unknown }).code === '57014') return true;
  }
  return false;
}

type RelationalSchema = RelationalSchemaConfig<TablesRelationalConfig>;
type Query = (...args: unknown[]) => Promise<unknown>;

const dialect = new PgDialect();

/** Drizzle hands the client a query config; its `text` holds placeholders, never values. */
const statementTextOf = (query: unknown): string | undefined =>
  typeof query === 'string' ? query : (query as { text?: string } | undefined)?.text;

const sqlStateOf = (error: unknown): unknown => {
  const cause = error instanceof Error && error.cause !== undefined ? error.cause : error;
  return (cause as { code?: unknown } | null)?.code;
};

/** A Drizzle transaction object whose every statement goes through `query`. */
function transactionOver(query: Query, schema: RelationalSchema): TenantTransaction {
  const client = { query } as unknown as pg.PoolClient;
  const session = new NodePgSession(client, dialect, schema);
  return new NodePgTransaction(dialect, session, schema) as unknown as TenantTransaction;
}

/**
 * Runs `run` in one transaction on a connection this function owns from checkout to release.
 *
 * The connection goes back to the pool only when PostgreSQL confirmed the final COMMIT or
 * ROLLBACK. After a failed BEGIN, COMMIT or ROLLBACK, or any client-side read timeout, its state
 * is unknown (it may still be inside the transaction, with the request's settings bound), so it
 * is destroyed and the server rolls back. Drizzle's own `transaction` does not do this.
 */
export async function runTransaction<T>(
  pool: pg.Pool,
  schema: RelationalSchema,
  logger: TransactionLogger,
  run: (transaction: TenantTransaction) => Promise<T>,
  config?: PgTransactionConfig,
): Promise<T> {
  const connection = await pool.connect();
  let readTimeout: Error | undefined;
  let isOpen = true;
  let isReusable = false;
  /** The first failure no savepoint rollback has undone: what a rolled-back COMMIT comes from. */
  let failed: FailedStatement | undefined;

  const send: Query = async (...args) => {
    // After a read timeout the connection is still busy with the abandoned statement, so
    // anything more would only queue behind it: fail at once with the same error.
    if (readTimeout !== undefined) {
      throw readTimeout;
    }
    const statement = statementTextOf(args[0]);
    try {
      const result = await (connection.query.bind(connection) as unknown as Query)(...args);
      if (statement?.startsWith('rollback to savepoint') === true) {
        failed = undefined;
      }
      return result;
    } catch (error) {
      failed ??= { error, query: statement };
      if (error instanceof Error && error.message === READ_TIMEOUT_MESSAGE) {
        readTimeout = error;
      }
      throw error;
    }
  };
  const control = transactionOver(send, schema);
  // What the caller gets stops working when the transaction ends: a query left running by the
  // callback must never reach this connection once another request holds it.
  const transaction = transactionOver(
    (...args) => (isOpen ? send(...args) : Promise.reject(new TransactionClosedError())),
    schema,
  );

  const rollback = async (): Promise<void> => {
    if (readTimeout !== undefined) {
      return;
    }
    try {
      await control.execute(sql`rollback`);
      isReusable = true;
    } catch (error) {
      // Not rethrown: the caller gets the error that caused the rollback.
      logger.error({ err: error, sqlState: sqlStateOf(error) }, 'Transaction rollback failed');
    }
  };

  try {
    await control.execute(sql`begin`);
    if (config !== undefined) {
      await control.setTransaction(config);
    }
    let result: T;
    try {
      result = await run(transaction);
      // The callback may have caught a timeout: its statement's outcome is still unknown.
      if (readTimeout !== undefined) {
        throw readTimeout;
      }
    } catch (error) {
      isOpen = false;
      await rollback();
      throw error;
    }
    isOpen = false;
    const commit = await control.execute(sql`commit`);
    isReusable = true;
    if (commit.command !== 'COMMIT') {
      logger.warn({ answer: commit.command }, 'COMMIT rolled the transaction back');
      throw new TransactionRolledBackError(failed);
    }
    return result;
  } finally {
    isOpen = false;
    if (isReusable) {
      connection.release();
    } else {
      logger.warn(
        { reason: readTimeout === undefined ? 'unconfirmed_transaction_end' : 'read_timeout' },
        'Discarding a database connection in an unknown state',
      );
      connection.release(true);
    }
  }
}

/**
 * The application's Drizzle client over `pool`, whose `transaction` (and so `withScope` and
 * `withTenant`) is `runTransaction`. Savepoints inside a transaction are Drizzle's own and run
 * on the same connection.
 */
export function createDatabaseClient(pool: pg.Pool, logger: TransactionLogger): AppDatabase {
  const database: AppDatabase = drizzle(pool, { schema: tables });
  const { fullSchema, schema, tableNamesMap } = database._;
  const relational = { fullSchema, schema, tableNamesMap } as unknown as RelationalSchema;
  database.transaction = <T>(
    run: (transaction: TenantTransaction) => Promise<T>,
    config?: PgTransactionConfig,
  ): Promise<T> => runTransaction(pool, relational, logger, run, config);
  return database;
}
