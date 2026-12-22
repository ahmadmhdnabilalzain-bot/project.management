import type { AuthAuditEvent } from '../ports/auth-audit.port.js';
import type { SessionRecord } from '../domain/session-record.js';
import type { AuthAuditService } from './auth-audit.service.js';
import type { SessionService } from './session.service.js';
import { keptAcrossStepUp } from './step-up-rules.js';

export type RaiseOutcome =
  | { readonly ok: true }
  /** `why` is for the log. */
  | { readonly ok: false; readonly why: string };

/**
 * Puts the raised session in the place of the one it raises. The order matters: the successor is
 * written, its audit row is appended, and only then is the old session taken over, atomically. So
 * a failed append keeps the old session, an ending of the old one at any moment ends the new one,
 * and of two step-ups of one session only one gets it.
 *
 * Whatever can fail comes before the take-over. After it the old session is gone, so nothing here
 * may stop the browser from getting the new one: later failures are logged, not thrown.
 */
export async function raiseSession(
  deps: {
    readonly sessions: SessionService;
    readonly audit: AuthAuditService;
    readonly log: { error(context: object, message: string): void };
  },
  input: {
    readonly replaces: { readonly hash: string; readonly record: SessionRecord };
    readonly hash: string;
    readonly record: SessionRecord;
    /** Says the person signed in again: what evidence points to, so it comes first. */
    readonly reauthenticated: AuthAuditEvent;
    /** Says the session was raised: recorded only once it is. */
    readonly raised: AuthAuditEvent;
    /** Told at once of the sessions the cap ended, so they are audited even if this then throws. */
    readonly onEvicted: (hashes: readonly string[]) => void;
  },
): Promise<RaiseOutcome> {
  const { sessions, audit, log } = deps;
  const { replaces, hash, record } = input;
  const tenantId = replaces.record.activeTenantId;
  const removeUnused = async () => {
    // Nobody will ever hold this session; the failure that led here is the one to report.
    try {
      await sessions.destroy(hash, record);
    } catch (cleanUp) {
      log.error({ err: cleanUp }, 'An unused successor session could not be removed');
    }
  };
  const discard = async (why: string): Promise<RaiseOutcome> => {
    await sessions.destroy(hash, record);
    return { ok: false, why };
  };

  let chained: boolean;
  let current: SessionRecord | null;
  try {
    input.onEvicted(await sessions.createSuccessor(replaces, record, hash));
    chained = await audit.recordEvidence(input.reauthenticated);
    current = await sessions.find(replaces.hash);
  } catch (error) {
    await removeUnused();
    throw error;
  }
  if (tenantId !== null && !chained) return discard('the audit trail could not be written');
  if (current === null) return discard('the session has ended');
  if (current.activeTenantId !== tenantId) return discard('the company account changed');

  let takenOver: Awaited<ReturnType<SessionService['takeOver']>>;
  try {
    takenOver = await sessions.takeOver(replaces, replaces.record.kcSid === record.kcSid);
  } catch (error) {
    // This request did not take the old session, so it hands out no other.
    await removeUnused();
    throw error;
  }
  if (takenOver === null) return discard('the session has ended');
  const { record: taken, cleanUpFailure } = takenOver;
  if (cleanUpFailure !== undefined) {
    log.error({ err: cleanUpFailure }, 'Clean-up after a session take-over failed');
  }
  if (taken.activeTenantId !== tenantId) return discard('the company account changed');

  let kept: SessionRecord | null = record;
  try {
    // What another request chose meanwhile is kept; `null` when the successor has been ended.
    kept = await sessions.amend(hash, (latest) => ({
      ...latest,
      ...keptAcrossStepUp(taken),
      ...(chained && tenantId !== null ? { authEventTenantId: tenantId } : {}),
    }));
    if (kept !== null) await sessions.indexProviderSession(kept, hash);
  } catch (error) {
    log.error({ err: error }, 'The raised session could not be completed');
  }
  if (kept === null) return { ok: false, why: 'the session has ended' };
  await audit.record(input.raised);
  return { ok: true };
}
