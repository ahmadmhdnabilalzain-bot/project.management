import { backoffMs } from './backoff.js';
import type { EventRelay, RelaySettings } from './relay.js';
import type { EventLogger } from '../observability/ports.js';

export interface LoopDependencies {
  readonly relay: Pick<EventRelay, 'tick'>;
  readonly settings: Pick<RelaySettings, 'pollIntervalMs'>;
  readonly logger: EventLogger;
  /** Resolves after `ms`, or early when the signal aborts. Injected so tests need no real timers. */
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly random?: () => number;
}

/**
 * Runs ticks until `signal` aborts. A full batch is followed at once by the next tick;
 * an empty or short one waits the poll interval; a database or Valkey error backs off
 * exponentially with jitter. SIGTERM handling: abort the signal, and the loop finishes
 * the current tick and returns (leases expire on their own, nothing is released).
 */
export async function runRelayLoop(deps: LoopDependencies, signal: AbortSignal): Promise<void> {
  const random = deps.random ?? Math.random;
  let failures = 0;
  while (!signal.aborted) {
    let waitMs = deps.settings.pollIntervalMs;
    try {
      const outcome = await deps.relay.tick();
      failures = outcome.kind === 'published' && outcome.transportFailed ? failures + 1 : 0;
      if (failures > 0) {
        waitMs = backoffMs(failures, random);
      } else if (outcome.kind === 'published' && outcome.full) {
        waitMs = 0;
      }
    } catch (error) {
      failures += 1;
      waitMs = backoffMs(failures, random);
      deps.logger.error(
        {
          code: 'RELAY_TICK_FAILED',
          cause: error instanceof Error ? error.name : 'unknown',
          failures,
        },
        'relay tick failed; backing off',
      );
    }
    if (waitMs > 0) {
      await deps.sleep(waitMs, signal);
    }
  }
}
