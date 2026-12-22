/**
 * Reads the outbox for the republish command, as `pm_relay`. Read-only: it marks nothing and
 * takes no lease, so it never disturbs a running relay.
 */
import type pg from 'pg';
import { ENVELOPE_MAX_AGE_MS } from '../envelope.js';
import {
  type ClaimedRow,
  type ClaimRecord,
  ROW_COLUMNS,
  toClaimedRow,
} from '../relay/relay-store.js';

export interface OutboxWindow {
  /** The event types the named consumer subscribes to. */
  readonly eventTypes: readonly string[];
  /** Rows written at or after this, by the database clock. */
  readonly since: Date;
  /** Rows written before this. */
  readonly until: Date;
}

export interface TenantCount {
  readonly tenantId: string;
  /** Rows the command would send. */
  readonly eligible: number;
  /** Too old for a consumer to accept (ADR-0013 D3). */
  readonly tooOld: number;
  /** Held back by the relay until a person releases them. */
  readonly quarantined: number;
}

const IN_WINDOW = `event_type = any($1::text[]) and created_at >= $2 and created_at < $3`;
const FRESH = `occurred_at >= now() - make_interval(secs => $4::double precision)`;
const MAX_AGE_SECONDS = ENVELOPE_MAX_AGE_MS / 1_000;

const parameters = ({ eventTypes, since, until }: OutboxWindow) => [eventTypes, since, until];

export class OutboxWindowReader {
  constructor(private readonly pool: pg.Pool) {}

  /** The database's time: the window's default end, fixed once per run. */
  async now(): Promise<Date> {
    const result = await this.pool.query<{ now: Date }>('select now() as now');
    const now = result.rows[0]?.now;
    if (now === undefined) {
      throw new Error('The database returned no time.');
    }
    return now;
  }

  async count(window: OutboxWindow): Promise<readonly TenantCount[]> {
    const result = await this.pool.query<{
      tenant_id: string;
      eligible: number;
      too_old: number;
      quarantined: number;
    }>(
      `select tenant_id,
              count(*) filter (where quarantined_at is null and ${FRESH})::int as eligible,
              count(*) filter (where quarantined_at is null and not (${FRESH}))::int as too_old,
              count(*) filter (where quarantined_at is not null)::int as quarantined
         from outbox_event where ${IN_WINDOW}
        group by tenant_id order by tenant_id`,
      [...parameters(window), MAX_AGE_SECONDS],
    );
    return result.rows.map((row) => ({
      tenantId: row.tenant_id,
      eligible: row.eligible,
      tooOld: row.too_old,
      quarantined: row.quarantined,
    }));
  }

  /** The next rows after `seq` to send, oldest first, of the given tenants only. */
  async page(
    window: OutboxWindow,
    tenantIds: readonly string[],
    afterSeq: number,
    limit: number,
  ): Promise<readonly ClaimedRow[]> {
    const result = await this.pool.query<Omit<ClaimRecord, 'lease_ms'>>(
      `select ${ROW_COLUMNS} from outbox_event
        where ${IN_WINDOW} and quarantined_at is null and ${FRESH}
          and tenant_id = any($5::uuid[]) and seq > $6
        order by outbox_event.seq limit $7`,
      [...parameters(window), MAX_AGE_SECONDS, tenantIds, afterSeq, limit],
    );
    return result.rows.map(toClaimedRow);
  }
}
