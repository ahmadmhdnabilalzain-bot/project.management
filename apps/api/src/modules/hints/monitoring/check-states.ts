/**
 * The state of each check in this installation, and the tally its own verdicts add up to. The
 * tally is a table of the installation because a verdict itself is seen only by the company that
 * gave it; it holds no words and no company.
 */
import {
  aiHintCheckSuppressedV1,
  type HintCheckState,
  type HintCheckStateReason,
} from '@pm/contracts';
import { and, count, eq, gt, ne } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import {
  aiHintCheckStates,
  aiHintCheckVerdicts,
  type HINT_FEEDBACK_VERDICTS,
} from '../hints.schema.js';
import { shouldSuppress, SUPPRESSION_WINDOW_DAYS } from './suppression-rule.js';

export interface CheckStateRow {
  readonly checkId: string;
  readonly state: HintCheckState;
  readonly reason: HintCheckStateReason;
  readonly changedAt: Date;
}

export async function checkStates(tx: TenantTransaction): Promise<Map<string, CheckStateRow>> {
  const rows = await tx.select().from(aiHintCheckStates);
  return new Map(rows.map((row) => [row.checkId, row]));
}

const checksIn = async (
  tx: TenantTransaction,
  states: readonly HintCheckState[],
): Promise<Set<string>> => {
  const rows = [...(await checkStates(tx)).values()];
  return new Set(rows.filter((row) => states.includes(row.state)).map((row) => row.checkId));
};

/** Checks that give no new hints. Read for every run, so a switch needs no restart. */
export const checksOff = (tx: TenantTransaction): Promise<Set<string>> =>
  checksIn(tx, ['suppressed', 'killed']);

/** Checks whose shown hints are hidden as well. */
export const killedChecks = (tx: TenantTransaction): Promise<Set<string>> =>
  checksIn(tx, ['killed']);

export async function setCheckState(
  tx: TenantTransaction,
  row: { tenantId: string; checkId: string; state: HintCheckState; reason: HintCheckStateReason },
): Promise<void> {
  const changedAt = new Date();
  await tx
    .insert(aiHintCheckStates)
    .values({ ...row, changedAt })
    .onConflictDoUpdate({
      target: [aiHintCheckStates.tenantId, aiHintCheckStates.checkId],
      set: { state: row.state, reason: row.reason, changedAt },
    });
}

export interface VerdictToTally {
  readonly tenantId: string;
  readonly userId: string;
  readonly hintId: string;
  readonly checkId: string;
  readonly verdict: (typeof HINT_FEEDBACK_VERDICTS)[number];
}

/**
 * Counts one person's verdict, and switches the check off when the rule says so: then the
 * administrators are told.
 */
export async function tallyVerdict(
  tx: TenantTransaction,
  { audit, outbox }: { audit: Pick<AuditWriter, 'record'>; outbox: Pick<Outbox, 'emit'> },
  verdict: VerdictToTally,
): Promise<void> {
  const createdAt = new Date();
  await tx
    .insert(aiHintCheckVerdicts)
    .values({ ...verdict, createdAt })
    .onConflictDoUpdate({
      target: [
        aiHintCheckVerdicts.tenantId,
        aiHintCheckVerdicts.hintId,
        aiHintCheckVerdicts.userId,
      ],
      set: { verdict: verdict.verdict, createdAt },
    });

  const current = (await checkStates(tx)).get(verdict.checkId);
  if (current !== undefined && current.state !== 'on') return;
  const windowStart = new Date(createdAt.getTime() - SUPPRESSION_WINDOW_DAYS * 86_400_000);
  // Switched back on by a person: what was said before that does not count again.
  const since =
    current !== undefined && current.changedAt > windowStart ? current.changedAt : windowStart;
  const inWindow = and(
    eq(aiHintCheckVerdicts.checkId, verdict.checkId),
    gt(aiHintCheckVerdicts.createdAt, since),
  );
  const [all] = await tx.select({ n: count() }).from(aiHintCheckVerdicts).where(inWindow);
  const [bad] = await tx
    .select({ n: count() })
    .from(aiHintCheckVerdicts)
    .where(and(inWindow, ne(aiHintCheckVerdicts.verdict, 'useful')));
  if (!shouldSuppress({ bad: bad?.n ?? 0, total: all?.n ?? 0 })) return;
  await setCheckState(tx, {
    tenantId: verdict.tenantId,
    checkId: verdict.checkId,
    state: 'suppressed',
    reason: 'auto_feedback',
  });
  await audit.record(tx, {
    actorType: 'system',
    actorId: null,
    action: 'ai_review_hints.check_suppressed',
    recordType: 'ai_hint_check',
    recordId: verdict.tenantId,
    after: { checkId: verdict.checkId, total: all?.n ?? 0, bad: bad?.n ?? 0 },
  });
  await outbox.emit(tx, aiHintCheckSuppressedV1, {
    aggregateId: verdict.tenantId,
    aggregateVersion: 1,
    actor: { type: 'system' },
    payload: { check_id: verdict.checkId },
  });
}
