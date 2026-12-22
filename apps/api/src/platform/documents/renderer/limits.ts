export interface RenderLimits {
  /** Whole render, queueing and validation included. */
  readonly timeoutMs: number;
  readonly concurrency: number;
  readonly queued: number;
  readonly maxInputBytes: number;
  readonly maxOutputBytes: number;
  readonly maxPages: number;
}

/** ADR-0017 D1 and D6. Concurrency matches `CHROMIUM_MAX_CONCURRENCY` of the instance. */
export const DEFAULT_RENDER_LIMITS: RenderLimits = {
  timeoutMs: 60_000,
  concurrency: 3,
  queued: 20,
  maxInputBytes: 10 * 1024 * 1024,
  maxOutputBytes: 100 * 1024 * 1024,
  // Measured: up to 0.85 s a page on a loaded machine, within `timeoutMs` with room to queue.
  maxPages: 50,
};
