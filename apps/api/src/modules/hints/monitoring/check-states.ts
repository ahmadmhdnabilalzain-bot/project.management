/**
 * The state of each check in this installation, and the tally its own verdicts add up to. The
 * tally is a table of the installation because a verdict itself is seen only by the company that
 * gave it; it holds no words and no company.
 */
import type { HintCheckState, HintCheckStateReason } from '@pm/contracts';
import { and, count, eq, gt, ne } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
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

export async function suppressedChecks(tx: TenantTransaction): Promise<Set<string>> {
  const states = await checkStates(tx);
  return new Set(
    [...states.values()].filter((row) => row.state === 'suppressed').map((row) => row.checkId),
  );
}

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

/** Counts one person's verdict, and switches the check off when the rule says so. */
export async function tallyVerdict(
  tx: TenantTransaction,
  audit: Pick<AuditWriter, 'record'>,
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
  if (current?.state === 'suppressed') return;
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
}
