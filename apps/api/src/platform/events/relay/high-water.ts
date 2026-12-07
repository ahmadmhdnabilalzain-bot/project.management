/**
 * The relay's high-water mark (ADR-0013 D2, D12). A full Valkey with `noeviction`
 * rejects writes, so workers could not even record completions and the backlog
 * could never drain. The relay therefore stops publishing early and lets rows wait
 * in PostgreSQL, which is the safe place for them.
 *
 * Pause at memory above 80% of `maxmemory`, or when ANY consumer queue has more than
 * the waiting limit. Resume only below 75% memory and with every queue below 80% of its
 * limit; the gap prevents flapping.
 */
export type PauseReason = 'memory' | 'queue_depth';

export interface HighWaterReading {
  /** `used_memory / maxmemory`. */
  readonly memoryRatio: number;
  /** Waiting jobs of the fullest consumer queue. */
  readonly maxWaiting: number;
}

export const PAUSE_MEMORY_RATIO = 0.8;
export const RESUME_MEMORY_RATIO = 0.75;
export const RESUME_QUEUE_FRACTION = 0.8;

export class HighWaterGate {
  private paused: PauseReason | undefined;

  constructor(private readonly waitingLimit: number) {}

  /** The reason publishing is paused, or `undefined` when it may proceed. */
  evaluate(reading: HighWaterReading): PauseReason | undefined {
    const memoryHigh = reading.memoryRatio > PAUSE_MEMORY_RATIO;
    const queueHigh = reading.maxWaiting > this.waitingLimit;
    if (memoryHigh) {
      this.paused = 'memory';
    } else if (queueHigh) {
      this.paused = 'queue_depth';
    } else if (this.paused !== undefined && this.canResume(reading)) {
      this.paused = undefined;
    }
    return this.paused;
  }

  private canResume(reading: HighWaterReading): boolean {
    return (
      reading.memoryRatio < RESUME_MEMORY_RATIO &&
      reading.maxWaiting < this.waitingLimit * RESUME_QUEUE_FRACTION
    );
  }
}
