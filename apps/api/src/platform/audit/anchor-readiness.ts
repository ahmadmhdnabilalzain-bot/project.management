/**
 * What the anchors are worth right now: said in the log at start, in the readiness output and as
 * `pm.audit.anchor.ready`. Every later lock check, the daily job's too, updates it.
 */
import { metrics } from '@opentelemetry/api';
import { errorClassName } from '../events/consumers/error-sanitiser.js';
import type { EventLogger } from '../events/observability/ports.js';
import { createGauge } from '../telemetry/metrics/instruments.js';
import type { AuditAnchorStore } from './audit-anchor-store.js';

/** A store that does not answer must not hold up the start. */
const START_CHECK_TIMEOUT_MS = 5_000;

export interface AnchorReadiness {
  /** The store whose lock checks move `status`; `null` without a bucket. */
  readonly anchors: AuditAnchorStore | null;
  /** For the readiness output: it never turns readiness off. */
  readonly status: () => 'up' | 'down';
}

/** Never throws: the worker starts whatever the bucket says, and the daily job fails for it. */
export async function watchAnchorStore(
  store: AuditAnchorStore | null,
  logger: EventLogger,
): Promise<AnchorReadiness> {
  let ready = false;
  createGauge(metrics.getMeter('pm.audit'), 'pm.audit.anchor.ready', (result) => {
    result.observe(ready ? 1 : 0, {});
  });
  const status = (): 'up' | 'down' => (ready ? 'up' : 'down');
  if (store === null) {
    logger.warn(
      { code: 'AUDIT_ANCHOR_NOT_CONFIGURED' },
      'no audit anchor bucket is set: a removal of the newest audit entries is not detected. A production installation must configure one',
    );
    return { anchors: null, status };
  }
  const anchors: AuditAnchorStore = {
    put: (anchor) => store.put(anchor),
    read: (now) => store.read(now),
    assertLocked: async (signal) => {
      ready = false;
      await store.assertLocked(signal);
      ready = true;
    },
  };
  await anchors
    .assertLocked(AbortSignal.timeout(START_CHECK_TIMEOUT_MS))
    .catch((error: unknown) => {
      logger.error(
        { code: 'AUDIT_ANCHOR_UNUSABLE', cause: errorClassName(error) },
        'the audit anchor bucket could not be confirmed as locked',
      );
    });
  return { anchors, status };
}
