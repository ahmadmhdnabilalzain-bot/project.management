import type pg from 'pg';

/** The relay's deletes of old transport rows (ADR-0013 D7). One call is one short statement. */
export interface RetentionStore {
  /** Deletes up to `limit` rows published more than `retentionDays` ago. Returns how many. */
  purgeOutbox(retentionDays: number, limit: number): Promise<number>;
  /** Deletes up to `limit` inbox rows older than the window a delivery can come back in. */
  purgeInbox(limit: number): Promise<number>;
}

/**
 * How long a consumer remembers an event. It must stay above the age limit of an envelope (33 days,
 * `envelope.ts`) and the 30 days a failed job is kept, or a late replay would apply twice. The
 * database's delete policy holds the same figure.
 */
export const INBOX_RETENTION_DAYS = 35;

// An unpublished row has no `published_at`, so it never matches.
const PURGE_OUTBOX_SQL = `
  delete from outbox_event where id in (
    select id from outbox_event
     where published_at < now() - make_interval(days => $1::int)
     order by published_at
     limit $2)`;

const PURGE_INBOX_SQL = `
  delete from inbox_event where (consumer, event_id) in (
    select consumer, event_id from inbox_event
     where processed_at < now() - make_interval(days => $1::int)
     order by processed_at
     limit $2)`;

export class PgRetentionStore implements RetentionStore {
  constructor(private readonly pool: pg.Pool) {}

  async purgeOutbox(retentionDays: number, limit: number): Promise<number> {
    const result = await this.pool.query(PURGE_OUTBOX_SQL, [retentionDays, limit]);
    return result.rowCount ?? 0;
  }

  async purgeInbox(limit: number): Promise<number> {
    const result = await this.pool.query(PURGE_INBOX_SQL, [INBOX_RETENTION_DAYS, limit]);
    return result.rowCount ?? 0;
  }
}
