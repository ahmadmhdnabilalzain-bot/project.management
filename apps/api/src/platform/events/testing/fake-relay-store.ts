import type { Clock } from '../clock.js';
import type { BacklogStats, ClaimedRow, ClaimResult, RelayStore } from '../relay/relay-store.js';

interface StoredRow {
  readonly row: ClaimedRow;
  claimedBy: string | null;
  claimExpiresAt: number | null;
  claimCount: number;
  publishedAt: number | null;
  quarantinedAt: number | null;
}

/**
 * An in-memory stand-in with the same claim, lease, quarantine and mark semantics as
 * the SQL in `PgRelayStore`, driven by an injected clock. For unit tests of relay
 * logic only; the SQL itself is proved by the integration tests.
 */
export class FakeRelayStore implements RelayStore {
  private readonly rows: StoredRow[] = [];
  /** Lease length reported to the relay, in milliseconds. Tests lower it to hit the lease check. */
  leaseRemainingOverrideMs: number | undefined;

  constructor(private readonly clock: Clock) {}

  add(row: ClaimedRow): void {
    this.rows.push({
      row,
      claimedBy: null,
      claimExpiresAt: null,
      claimCount: 0,
      publishedAt: null,
      quarantinedAt: null,
    });
  }

  state(id: string): StoredRow | undefined {
    return this.rows.find((stored) => stored.row.id === id);
  }

  private get now(): number {
    return this.clock.now().getTime();
  }

  quarantinePoison(maxClaims: number): Promise<number> {
    const poison = this.rows.filter(
      (stored) =>
        stored.publishedAt === null &&
        stored.quarantinedAt === null &&
        stored.claimCount >= maxClaims &&
        stored.claimExpiresAt !== null &&
        stored.claimExpiresAt < this.now,
    );
    poison.forEach((stored) => {
      stored.quarantinedAt = this.now;
    });
    return Promise.resolve(poison.length);
  }

  claim(relayId: string, leaseSeconds: number, batchSize: number): Promise<ClaimResult> {
    const available = this.rows
      .filter(
        (stored) =>
          stored.publishedAt === null &&
          stored.quarantinedAt === null &&
          (stored.claimExpiresAt === null || stored.claimExpiresAt < this.now),
      )
      .sort((left, right) => left.row.seq - right.row.seq)
      .slice(0, batchSize);
    available.forEach((stored) => {
      stored.claimedBy = relayId;
      stored.claimExpiresAt = this.now + leaseSeconds * 1_000;
      stored.claimCount += 1;
    });
    return Promise.resolve({
      // The real statement returns rows in no promised order; shuffle to prove the relay sorts.
      rows: available.map((stored) => stored.row).reverse(),
      leaseRemainingMs: this.leaseRemainingOverrideMs ?? leaseSeconds * 1_000,
    });
  }

  markPublished(relayId: string, ids: readonly string[]): Promise<number> {
    const marked = this.rows.filter(
      (stored) =>
        ids.includes(stored.row.id) && stored.claimedBy === relayId && stored.publishedAt === null,
    );
    marked.forEach((stored) => {
      stored.publishedAt = this.now;
      stored.claimExpiresAt = null;
    });
    return Promise.resolve(marked.length);
  }

  releaseClaims(relayId: string, ids: readonly string[], refundAttempt: boolean): Promise<void> {
    this.rows
      .filter(
        (stored) =>
          ids.includes(stored.row.id) &&
          stored.claimedBy === relayId &&
          stored.publishedAt === null,
      )
      .forEach((stored) => {
        stored.claimedBy = null;
        stored.claimExpiresAt = null;
        stored.claimCount = refundAttempt ? Math.max(stored.claimCount - 1, 0) : stored.claimCount;
      });
    return Promise.resolve();
  }

  backlog(): Promise<BacklogStats> {
    const open = this.rows.filter(
      (stored) => stored.publishedAt === null && stored.quarantinedAt === null,
    );
    return Promise.resolve({
      unpublished: open.length,
      quarantined: this.rows.filter((stored) => stored.quarantinedAt !== null).length,
      oldestUnpublishedAgeSeconds: 0,
    });
  }

  releaseQuarantine(eventId: string): Promise<boolean> {
    const stored = this.state(eventId);
    if (stored?.quarantinedAt === null || stored === undefined) {
      return Promise.resolve(false);
    }
    stored.quarantinedAt = null;
    stored.claimCount = 0;
    stored.claimedBy = null;
    stored.claimExpiresAt = null;
    return Promise.resolve(true);
  }
}
