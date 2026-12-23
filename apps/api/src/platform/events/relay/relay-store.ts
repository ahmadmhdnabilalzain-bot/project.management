import type pg from 'pg';

/** One claimed outbox row, in the shape the relay turns into envelopes (ADR-0013 D2). */
export interface ClaimedRow {
  readonly id: string;
  readonly seq: number;
  readonly tenantId: string;
  readonly projectId: string | null;
  readonly eventType: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly aggregateVersion: number;
  readonly payload: Record<string, unknown>;
  readonly actorType: 'user' | 'organisation' | 'device' | 'system';
  readonly actorId: string | null;
  readonly occurredAt: Date;
  readonly correlationId: string;
  readonly causationId: string | null;
  readonly traceparent: string | null;
  readonly tracestate: string | null;
  readonly rulePackVersion: string | null;
}

export interface ClaimResult {
  /** Rows sorted by `seq`: UPDATE ... RETURNING promises no order, so the store sorts. */
  readonly rows: readonly ClaimedRow[];
  /** Lease left at claim time, by the database clock, in milliseconds. */
  readonly leaseRemainingMs: number;
}

export interface QuarantinedRow {
  readonly eventId: string;
  readonly eventType: string;
  readonly tenantId: string;
  readonly claimCount: number;
  readonly quarantinedAt: Date;
}

export interface BacklogStats {
  /** Unpublished, not quarantined. */
  readonly unpublished: number;
  readonly quarantined: number;
  /** Age of the oldest unpublished, not quarantined row, in seconds; 0 when there is none. */
  readonly oldestUnpublishedAgeSeconds: number;
}

/**
 * The relay's view of the outbox table. Every method is one short statement or
 * transaction: the relay never holds a database transaction open while it talks to
 * Valkey (Standards §8), and uses no session state, `LISTEN` or advisory lock, so it
 * is safe behind a transaction pooler (ADR-0013 D2).
 */
export interface RelayStore {
  /**
   * Quarantines rows claimed `maxClaims` times or more that no live lease protects
   * (expired, or released without a refund). Returns their count.
   */
  quarantinePoison(maxClaims: number): Promise<number>;
  /** Leases up to `batchSize` of the oldest available rows to `relayId`. */
  claim(relayId: string, leaseSeconds: number, batchSize: number): Promise<ClaimResult>;
  /** Marks rows published. Only rows still leased by `relayId` change; returns how many did. */
  markPublished(relayId: string, ids: readonly string[]): Promise<number>;
  /**
   * Gives up a lease. With `refundAttempt` the claim does not count toward poison
   * quarantine: a Valkey outage must not quarantine healthy rows.
   */
  releaseClaims(relayId: string, ids: readonly string[], refundAttempt: boolean): Promise<void>;
  backlog(): Promise<BacklogStats>;
  /** Operator action: makes a quarantined row claimable again. Returns whether a row was released. */
  releaseQuarantine(eventId: string): Promise<boolean>;
}

export interface ClaimRecord {
  id: string;
  seq: string;
  tenant_id: string;
  project_id: string | null;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  aggregate_version: string;
  payload: Record<string, unknown>;
  actor_type: ClaimedRow['actorType'];
  actor_id: string | null;
  occurred_at: Date;
  correlation_id: string;
  causation_id: string | null;
  traceparent: string | null;
  tracestate: string | null;
  rule_pack_version: string | null;
  lease_ms: string;
}

/** The columns of a {@link ClaimedRow}, as `toClaimedRow` reads them. */
export const ROW_COLUMNS = `id, seq::text as seq, tenant_id, project_id, event_type, aggregate_type, aggregate_id,
            aggregate_version::text as aggregate_version, payload, actor_type, actor_id, occurred_at,
            correlation_id, causation_id, traceparent, tracestate, rule_pack_version`;

const CLAIM_SQL = `
  update outbox_event
     set claimed_by = $1,
         claim_expires_at = now() + make_interval(secs => $2::double precision),
         claim_count = claim_count + 1
   where id in (
     select id from outbox_event
      where published_at is null and quarantined_at is null
        and (claim_expires_at is null or claim_expires_at < now())
      order by seq
      limit $3
      for update skip locked)
  returning ${ROW_COLUMNS},
            (extract(epoch from (claim_expires_at - now())) * 1000)::text as lease_ms`;

const QUARANTINE_SQL = `
  update outbox_event set quarantined_at = now()
   where published_at is null and quarantined_at is null
     and claim_count >= $1 and (claim_expires_at is null or claim_expires_at < now())`;

const MARK_SQL = `
  update outbox_event set published_at = now(), claim_expires_at = null
   where id = any($2::uuid[]) and claimed_by = $1 and published_at is null`;

const RELEASE_SQL = `
  update outbox_event
     set claim_expires_at = null, claimed_by = null,
         claim_count = case when $3 then greatest(claim_count - 1, 0) else claim_count end
   where id = any($2::uuid[]) and claimed_by = $1 and published_at is null`;

/** The PostgreSQL store, run as the dedicated `pm_relay` role through its own pool. */
export class PgRelayStore implements RelayStore {
  constructor(private readonly pool: pg.Pool) {}

  async quarantinePoison(maxClaims: number): Promise<number> {
    const result = await this.pool.query(QUARANTINE_SQL, [maxClaims]);
    return result.rowCount ?? 0;
  }

  async claim(relayId: string, leaseSeconds: number, batchSize: number): Promise<ClaimResult> {
    const result = await this.pool.query<ClaimRecord>(CLAIM_SQL, [
      relayId,
      leaseSeconds,
      batchSize,
    ]);
    const rows = result.rows.map(toClaimedRow).sort((left, right) => left.seq - right.seq);
    const leaseRemainingMs = Number(result.rows[0]?.lease_ms ?? 0);
    return { rows, leaseRemainingMs };
  }

  async markPublished(relayId: string, ids: readonly string[]): Promise<number> {
    if (ids.length === 0) {
      return 0;
    }
    const result = await this.pool.query(MARK_SQL, [relayId, ids]);
    return result.rowCount ?? 0;
  }

  async releaseClaims(
    relayId: string,
    ids: readonly string[],
    refundAttempt: boolean,
  ): Promise<void> {
    if (ids.length > 0) {
      await this.pool.query(RELEASE_SQL, [relayId, ids, refundAttempt]);
    }
  }

  async backlog(): Promise<BacklogStats> {
    const unpublished = await this.pool.query<{ count: string; oldest_age: string | null }>(
      `select count(*)::text as count,
              extract(epoch from (now() - min(created_at)))::text as oldest_age
         from outbox_event where published_at is null and quarantined_at is null`,
    );
    const quarantined = await this.pool.query<{ count: string }>(
      'select count(*)::text as count from outbox_event where quarantined_at is not null',
    );
    return {
      unpublished: Number(unpublished.rows[0]?.count ?? 0),
      quarantined: Number(quarantined.rows[0]?.count ?? 0),
      oldestUnpublishedAgeSeconds: Number(unpublished.rows[0]?.oldest_age ?? 0),
    };
  }

  /** The quarantined rows, oldest first, by ids and codes only. For the operator command. */
  async listQuarantined(limit: number): Promise<QuarantinedRow[]> {
    const result = await this.pool.query<{
      id: string;
      event_type: string;
      tenant_id: string;
      claim_count: number;
      quarantined_at: Date;
    }>(
      `select id, event_type, tenant_id, claim_count, quarantined_at from outbox_event
        where quarantined_at is not null order by quarantined_at, seq limit $1`,
      [limit],
    );
    return result.rows.map((row) => ({
      eventId: row.id,
      eventType: row.event_type,
      tenantId: row.tenant_id,
      claimCount: row.claim_count,
      quarantinedAt: row.quarantined_at,
    }));
  }

  async releaseQuarantine(eventId: string): Promise<boolean> {
    const result = await this.pool.query(
      `update outbox_event set quarantined_at = null, claim_count = 0, claimed_by = null, claim_expires_at = null
        where id = $1 and quarantined_at is not null and published_at is null`,
      [eventId],
    );
    return (result.rowCount ?? 0) > 0;
  }
}

export function toClaimedRow(record: Omit<ClaimRecord, 'lease_ms'>): ClaimedRow {
  return {
    id: record.id,
    seq: Number(record.seq),
    tenantId: record.tenant_id,
    projectId: record.project_id,
    eventType: record.event_type,
    aggregateType: record.aggregate_type,
    aggregateId: record.aggregate_id,
    aggregateVersion: Number(record.aggregate_version),
    payload: record.payload,
    actorType: record.actor_type,
    actorId: record.actor_id,
    occurredAt: record.occurred_at,
    correlationId: record.correlation_id,
    causationId: record.causation_id,
    traceparent: record.traceparent,
    tracestate: record.tracestate,
    rulePackVersion: record.rule_pack_version,
  };
}
