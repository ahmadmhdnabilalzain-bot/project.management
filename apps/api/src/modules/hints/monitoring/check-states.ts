/**
 * The state of each check in this installation, and the tally its own verdicts add up to. The
 * tally is a table of the installation because a verdict itself is seen only by the company that
 * gave it; it holds no words and no company.
 */
import { randomUUID } from 'node:crypto';
import {
  aiHintCheckSuppressedV1,
  type HintCheckState,
  type HintCheckStateReason,
} from '@pm/contracts';
import { and, count, countDistinct, eq, gt, ne } from 'drizzle-orm';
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

/** A person's choice: it holds over whatever stood before. */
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

/**
 * Switches a check off on its verdicts, only if it is still on when the row is written: a person's
 * stop made in the meantime is never overwritten. False when nothing changed.
 */
export async function switchOffOnFeedback(
  tx: TenantTransaction,
  tenantId: string,
  checkId: string,
): Promise<boolean> {
  const off = { state: 'suppressed', reason: 'auto_feedback', changedAt: new Date() } as const;
  const written = await tx
    .insert(aiHintCheckStates)
    .values({ tenantId, checkId, ...off })
    .onConflictDoUpdate({
      target: [aiHintCheckStates.tenantId, aiHintCheckStates.checkId],
      set: off,
      setWhere: eq(aiHintCheckStates.state, 'on'),
    })
    .returning({ checkId: aiHintCheckStates.checkId });
  return written.length > 0;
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
    .select({ n: count(), people: countDistinct(aiHintCheckVerdicts.userId) })
    .from(aiHintCheckVerdicts)
    .where(and(inWindow, ne(aiHintCheckVerdicts.verdict, 'useful')));
  const counts = { bad: bad?.n ?? 0, total: all?.n ?? 0, badPeople: bad?.people ?? 0 };
  if (!shouldSuppress(counts)) return;
  if (!(await switchOffOnFeedback(tx, verdict.tenantId, verdict.checkId))) return;
  await audit.record(tx, {
    actorType: 'system',
    actorId: null,
    action: 'ai_review_hints.check_suppressed',
    recordType: 'ai_hint_check',
    recordId: verdict.tenantId,
    after: { checkId: verdict.checkId, total: counts.total, bad: counts.bad },
  });
  await outbox.emit(tx, aiHintCheckSuppressedV1, {
    // Each switch-off is its own event: a check can be switched on again and go off once more.
    aggregateId: randomUUID(),
    aggregateVersion: 1,
    actor: { type: 'system' },
    payload: { check_id: verdict.checkId },
  });
}
