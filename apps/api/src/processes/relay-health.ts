/**
 * What the health routes say about the relay loop (ADR-0013 D11, ADR-0018 O7). Kept apart from
 * the process so the rules are testable without a database or Valkey.
 */
import type { EventRelay, TickOutcome } from '../platform/events/relay/relay.js';
import type { HealthProbes } from './health-server.js';

/** A loop that has made no progress for this long is stuck. */
export const STALL_LIMIT_MS = 30_000;

export interface RelayHealthDependencies {
  readonly relay: Pick<EventRelay, 'tick' | 'isReady'>;
  /** True once a shutdown was asked for, when a stopped loop is expected. */
  readonly isStopping: () => boolean;
  readonly now?: () => number;
}

/** A tick that found work and got none of it through is not progress, however often it runs. */
const isProgress = (outcome: TickOutcome): boolean =>
  outcome.kind !== 'lease_too_short' &&
  !(outcome.kind === 'published' && outcome.claimed > 0 && outcome.marked === 0);

export class RelayHealth {
  private readonly now: () => number;
  private lastProgressAt: number;
  private stopped = false;

  constructor(private readonly deps: RelayHealthDependencies) {
    this.now = deps.now ?? Date.now;
    this.lastProgressAt = this.now();
  }

  /** The loop's tick, with its outcome noted. */
  readonly tick = async (): Promise<TickOutcome> => {
    const outcome = await this.deps.relay.tick();
    if (isProgress(outcome)) {
      this.lastProgressAt = this.now();
    }
    return outcome;
  };

  loopStopped(): void {
    this.stopped = true;
  }

  readonly probes: HealthProbes = {
    isAlive: () => !this.stopped || this.deps.isStopping(),
    checks: {
      relay: () =>
        this.deps.relay.isReady() && this.now() - this.lastProgressAt < STALL_LIMIT_MS
          ? Promise.resolve()
          : Promise.reject(new Error('the relay loop is not publishing')),
    },
  };
}
