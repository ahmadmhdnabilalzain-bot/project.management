import { randomUUID } from 'node:crypto';
import {
  type ProgressEntry,
  type ProgressVerification,
  type RecordProgressEntry,
  type VerifyProgressEntry,
} from '@pm/contracts';
import { evaluateClaim, reportedBp } from '@pm/progress';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import type { Clock } from '../../platform/events/clock.js';
import type { Outbox } from '../../platform/events/outbox.js';
import { recordDecisionFacts, recordEntryFacts } from './progress-facts.js';
import { ProgressCommandError, translateProgressError } from './progress.errors.js';
import {
  certifiedPosition,
  leafProgress,
  siteDate,
  supersedes,
  type Measure,
} from './progress-rules.js';
import type { ProgressGate } from './progress-gate.js';
import type {
  EntryRow,
  LeafConfig,
  LeafCurrentRow,
  ProgressNode,
  ProgressRepository,
} from './progress.repository.js';

export interface ProgressCaller {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
}

export interface ProgressDependencies {
  readonly repository: ProgressRepository;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly gate: ProgressGate;
  readonly clock: Clock;
  readonly logger: Pick<PinoLogger, 'info'>;
}

/**
 * The two progress commands (design `live-progress-report.md` §2 and §9): record a claim, decide
 * on a claim. Each runs inside the caller's `withScope` transaction, so the entry, the derived
 * current value, the audit event and the outbox event commit together or not at all. The policy
 * decision is the route's; this service holds the rules the policy cannot see.
 */
export class ProgressService {
  constructor(private readonly deps: ProgressDependencies) {}

  async recordEntry(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    input: RecordProgressEntry,
  ): Promise<ProgressEntry> {
    await this.assertMayWrite(tx, caller, projectId);
    const node = await this.lockedLeaf(tx, projectId, input.wbsNodeId);
    const config = this.configOf(node);
    if (input.asOfDate > siteDate(this.deps.clock.now())) {
      throw new RequestValidationError([{ path: 'asOfDate', message: 'Not in the future.' }]);
    }
    const current = await this.deps.repository.current(tx, node.id);
    const progress = await this.measured(tx, node.id, config, input);
    const { isCorrection } = this.claimCheck(progress.ppm, current, input.correctionReason);
    if (progress.ppm > 0) {
      await this.deps.gate.check(tx, node.id, { claimedPpm: progress.ppm });
      await this.deps.repository.markStarted(tx, node.id, input.asOfDate);
    }
    const entry = await this.deps.repository.insertEntry(tx, {
      tenantId: caller.tenantId,
      projectId,
      wbsNodeId: node.id,
      asOfDate: input.asOfDate,
      claimedBy: caller.userId,
      claimedByOrgId: caller.orgId,
      claimedPpm: progress.ppm,
      quantityMilli: input.quantityMilli ?? null,
      stepsDone: input.stepsDone === undefined ? null : [...new Set(input.stepsDone)].sort(byValue),
      manualBp: input.manualBp ?? null,
      isCorrection,
      correctionReason: input.correctionReason ?? null,
    });
    const next = withClaim(caller.tenantId, projectId, current, entry);
    await this.deps.repository.saveCurrent(tx, next);
    await recordEntryFacts(this.deps, tx, caller, projectId, entry, next.rowVersion);
    return {
      id: entry.id,
      wbsNodeId: node.id,
      asOfDate: entry.asOfDate,
      claimedBp: reportedBp(entry.claimedPpm),
      isCorrection,
      warnings: progress.warnings.map((warning) => warning.code),
    };
  }

  async verify(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
    entryId: string,
    input: VerifyProgressEntry,
  ): Promise<ProgressVerification> {
    await this.assertMayWrite(tx, caller, projectId);
    const entry = await this.deps.repository.findEntry(tx, projectId, entryId);
    if (entry === null) {
      throw new ProgressCommandError('referenceInvalid', 'The progress entry was not found.');
    }
    const node = await this.lockedLeaf(tx, projectId, entry.wbsNodeId);
    if (entry.claimedBy === caller.userId) {
      throw new ProgressCommandError(
        'ownEntry',
        'You entered this claim, so someone else decides.',
      );
    }
    const decision = await this.decisionValue(tx, node, entry, input);
    const current = await this.deps.repository.current(tx, node.id);
    if (current === null) throw new Error(`Leaf ${node.id} has an entry but no current row.`);
    const id = randomUUID();
    await this.deps.repository.insertVerification(tx, {
      id,
      tenantId: caller.tenantId,
      projectId,
      entryId,
      wbsNodeId: node.id,
      status: input.status,
      verifiedPpm: decision.ppm,
      verifiedQuantityMilli: decision.quantityMilli,
      comment: input.comment ?? null,
      verifiedBy: caller.userId,
      verifiedByOrgId: caller.orgId,
    });
    // A decision on an older entry never replaces the certified value of a newer one.
    const moves =
      decision.ppm !== null &&
      supersedes(entry.asOfDate, entry.entrySeq, certifiedPosition(current));
    const next: LeafCurrentRow = {
      ...current,
      ...(moves
        ? {
            certifiedVerificationId: id,
            certifiedPpm: decision.ppm,
            certifiedAsOf: entry.asOfDate,
            certifiedEntrySeq: entry.entrySeq,
          }
        : {}),
      rowVersion: current.rowVersion + 1,
    };
    await this.deps.repository.saveCurrent(tx, next);
    await recordDecisionFacts(this.deps, tx, caller, projectId, {
      id,
      entry,
      node,
      input,
      decision,
      publish: moves,
      version: next.rowVersion,
    });
    return {
      id,
      entryId,
      status: input.status,
      verifiedBp: decision.ppm === null ? null : reportedBp(decision.ppm),
      certifiedBp: next.certifiedPpm === null ? null : reportedBp(next.certifiedPpm),
    };
  }

  /** RULINGS §15: a suspended party reads and does not write; anyone else is not there at all. */
  private async assertMayWrite(
    tx: TenantTransaction,
    caller: ProgressCaller,
    projectId: string,
  ): Promise<void> {
    const access = await this.deps.repository.participation(tx, projectId, caller.orgId);
    if (access !== 'write') {
      throw new ProgressCommandError(
        'readOnlyParty',
        'Your organisation may not change anything on this project.',
      );
    }
  }

  private async lockedLeaf(
    tx: TenantTransaction,
    projectId: string,
    wbsNodeId: string,
  ): Promise<ProgressNode> {
    await this.deps.repository.lockLeaf(tx, wbsNodeId);
    const node = await this.deps.repository.findNode(tx, projectId, wbsNodeId);
    if (node === null) {
      throw new ProgressCommandError('referenceInvalid', 'The WBS node was not found.');
    }
    if (node.hasChildren) {
      throw new ProgressCommandError('nodeNotLeaf', 'Progress is claimed on a leaf of the WBS.');
    }
    return node;
  }

  private configOf(node: ProgressNode): LeafConfig {
    if (node.config === null) {
      throw new ProgressCommandError('nodeNotConfigured', 'This node has no progress method yet.');
    }
    return node.config;
  }

  private async measured(
    tx: TenantTransaction,
    wbsNodeId: string,
    config: LeafConfig,
    measure: Measure,
  ) {
    const steps =
      config.method === 'milestone_steps' ? await this.deps.repository.steps(tx, wbsNodeId) : [];
    try {
      return leafProgress(config, steps, measure);
    } catch (error) {
      throw translateProgressError(error);
    }
  }

  private claimCheck(
    claimedPpm: number,
    current: LeafCurrentRow | null,
    correctionReason: string | undefined,
  ): { readonly isCorrection: boolean } {
    try {
      return evaluateClaim({
        claimedPpm,
        lastCertifiedPpm: current?.certifiedPpm ?? null,
        correctionReason,
      });
    } catch (error) {
      throw translateProgressError(error);
    }
  }

  private async decisionValue(
    tx: TenantTransaction,
    node: ProgressNode,
    entry: EntryRow,
    input: VerifyProgressEntry,
  ): Promise<{ readonly ppm: number | null; readonly quantityMilli: number | null }> {
    if (input.status !== 'accepted' && input.comment === undefined) {
      throw new ProgressCommandError('commentRequired', 'Say why: a comment is required.');
    }
    const measured = [input.quantityMilli, input.stepsDone, input.manualBp];
    if (input.status !== 'adjusted') {
      if (measured.some((value) => value !== undefined)) {
        throw new RequestValidationError([
          { path: 'status', message: 'Only an adjustment carries a value.' },
        ]);
      }
      return input.status === 'rejected'
        ? { ppm: null, quantityMilli: null }
        : { ppm: entry.claimedPpm, quantityMilli: entry.quantityMilli };
    }
    const { ppm } = await this.measured(tx, node.id, this.configOf(node), input);
    return { ppm, quantityMilli: input.quantityMilli ?? null };
  }
}

const byValue = (left: number, right: number): number => left - right;

/** The derived row after a claim: the newest `as_of_date` wins, the later entry on a tie. */
function withClaim(
  tenantId: string,
  projectId: string,
  current: LeafCurrentRow | null,
  entry: EntryRow,
): LeafCurrentRow {
  if (current === null) {
    return {
      tenantId,
      projectId,
      wbsNodeId: entry.wbsNodeId,
      claimedEntryId: entry.id,
      claimedPpm: entry.claimedPpm,
      claimedAsOf: entry.asOfDate,
      certifiedVerificationId: null,
      certifiedPpm: null,
      certifiedAsOf: null,
      certifiedEntrySeq: null,
      rowVersion: 1,
    };
  }
  const newest = entry.asOfDate >= current.claimedAsOf;
  return {
    ...current,
    ...(newest
      ? { claimedEntryId: entry.id, claimedPpm: entry.claimedPpm, claimedAsOf: entry.asOfDate }
      : {}),
    rowVersion: current.rowVersion + 1,
  };
}
