import type { AuthAuditEvent } from '../ports/auth-audit.port.js';
import type { SessionRecord } from '../domain/session-record.js';
import type { AuthAuditService } from './auth-audit.service.js';
import type { SessionService } from './session.service.js';
import { keptAcrossStepUp } from './step-up-rules.js';

export type RaiseOutcome = {
  /** Sessions the cap ended while the successor was written: to audit whatever happens next. */
  readonly evicted: readonly string[];
} & (
  | { readonly ok: true }
  /** `why` is for the log. */
  | { readonly ok: false; readonly why: string }
);

/**
 * Puts the raised session in the place of the one it raises. The order matters: the successor is
 * written, its audit row is appended, and only then is the old session taken over, atomically. So
 * a failed append keeps the old session, an ending of the old one at any moment ends the new one,
 * and of two step-ups of one session only one gets it.
 */
export async function raiseSession(
  deps: { readonly sessions: SessionService; readonly audit: AuthAuditService },
  input: {
    readonly replaces: { readonly hash: string; readonly record: SessionRecord };
    readonly hash: string;
    readonly record: SessionRecord;
    /** Says the person signed in again: what evidence points to, so it comes first. */
    readonly reauthenticated: AuthAuditEvent;
    /** Says the session was raised: recorded only once it is. */
    readonly raised: AuthAuditEvent;
  },
): Promise<RaiseOutcome> {
  const { sessions, audit } = deps;
  const { replaces, hash, record } = input;
  const tenantId = replaces.record.activeTenantId;
  const evicted = await sessions.createSuccessor(replaces, record, hash);
  const discard = async (why: string): Promise<RaiseOutcome> => {
    await sessions.destroy(hash, record);
    return { ok: false, why, evicted };
  };

  const chained = await audit.recordEvidence(input.reauthenticated);
  if (tenantId !== null && !chained) return discard('the audit trail could not be written');
  const taken = await sessions.takeOver(replaces, replaces.record.kcSid === record.kcSid);
  if (taken === null) return discard('the session has ended');
  if (taken.activeTenantId !== tenantId) return discard('the company account changed');

  // What another request chose meanwhile is kept; `null` when the successor has been ended.
  const kept = await sessions.amend(hash, (current) => ({
    ...current,
    ...keptAcrossStepUp(taken),
    ...(chained && tenantId !== null ? { authEventTenantId: tenantId } : {}),
  }));
  if (kept === null) return { ok: false, why: 'the session has ended', evicted };
  await sessions.indexProviderSession(kept, hash);
  await audit.record(input.raised);
  return { ok: true, evicted };
}
