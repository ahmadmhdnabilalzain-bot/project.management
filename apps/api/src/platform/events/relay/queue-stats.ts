/** What the relay reads of each consumer queue for the queue metrics (ADR-0018 O8). */
export interface QueueStats {
  readonly wait: number;
  readonly active: number;
  readonly delayed: number;
  /** The dead-letter count: the failed set is the dead-letter queue (ADR-0013 D5). */
  readonly failed: number;
  /** When the oldest waiting job was added, in milliseconds; `undefined` when none waits. */
  readonly oldestWaitingAtMs: number | undefined;
}

export interface QueueStatsReader {
  queueStats(consumers: readonly string[]): Promise<Readonly<Record<string, QueueStats>>>;
}
