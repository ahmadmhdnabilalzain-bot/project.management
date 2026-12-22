import type { TransitClient } from './transit-client.js';

/** Far shorter than the token period (768 h), so a long outage still leaves weeks of margin. */
export const RENEW_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Renews a client's token now and then every hour. A failure is reported and tried again at the
 * next turn: the token stays good until its period ends, and readiness shows a refused one.
 * Returns the function that stops it.
 */
export function renewTokenPeriodically(
  client: Pick<TransitClient, 'renewToken'>,
  onFailure: (error: unknown) => void,
  intervalMs = RENEW_INTERVAL_MS,
): () => void {
  const renew = (): void => {
    client.renewToken().catch(onFailure);
  };
  renew();
  const timer = setInterval(renew, intervalMs);
  timer.unref();
  return () => {
    clearInterval(timer);
  };
}
