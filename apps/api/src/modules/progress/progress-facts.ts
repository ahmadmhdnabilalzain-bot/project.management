import { progressEntryRecordedV1, progressNodeCertifiedV1 } from '@pm/contracts';
import type { VerifyProgressEntry } from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ProgressCaller, ProgressDependencies } from './progress.service.js';
import type { EntryRow, ProgressNode } from './progress.repository.js';

/** What a command leaves behind beside its rows: the audit event, the outbox event and one log line. */
type FactDependencies = Pick<ProgressDependencies, 'audit' | 'outbox' | 'logger'>;

export async function recordEntryFacts(
  deps: FactDependencies,
  tx: TenantTransaction,
  caller: ProgressCaller,
  projectId: string,
  entry: EntryRow,
  version: number,
): Promise<void> {
  await deps.audit.record(tx, {
    actorType: 'user',
    actorId: caller.userId,
    action: 'progress.entry_record',
    recordType: 'progress_entry',
    recordId: entry.id,
    after: {
      projectId,
      wbsNodeId: entry.wbsNodeId,
      asOfDate: entry.asOfDate,
      claimedPpm: entry.claimedPpm,
      isCorrection: entry.isCorrection,
      correctionReason: entry.correctionReason,
    },
  });
  await deps.outbox.emit(tx, progressEntryRecordedV1, {
    aggregateId: entry.wbsNodeId,
    aggregateVersion: version,
    projectId,
    actor: { type: 'user', id: caller.userId },
    payload: { wbs_node_id: entry.wbsNodeId, entry_id: entry.id, as_of: entry.asOfDate },
  });
  deps.logger.info(
    { tenantId: caller.tenantId, projectId, entrySeq: entry.entrySeq },
    'Progress claim recorded',
  );
}

export async function recordDecisionFacts(
  deps: FactDependencies,
  tx: TenantTransaction,
  caller: ProgressCaller,
  projectId: string,
  facts: {
    readonly id: string;
    readonly entry: EntryRow;
    readonly node: ProgressNode;
    readonly input: VerifyProgressEntry;
    readonly decision: { readonly ppm: number | null; readonly quantityMilli: number | null };
    readonly publish: boolean;
    readonly version: number;
  },
): Promise<void> {
  const { id, entry, node, input, decision, publish, version } = facts;
  await deps.audit.record(tx, {
    actorType: 'user',
    actorId: caller.userId,
    action: `progress.entry_${input.status}`,
    recordType: 'progress_verification',
    recordId: id,
    after: {
      projectId,
      entryId: entry.id,
      wbsNodeId: node.id,
      verifiedPpm: decision.ppm,
      comment: input.comment ?? null,
    },
  });
  if (publish && decision.ppm !== null) {
    await deps.outbox.emit(tx, progressNodeCertifiedV1, {
      aggregateId: node.id,
      aggregateVersion: version,
      projectId,
      actor: { type: 'user', id: caller.userId },
      payload: {
        wbs_node_id: node.id,
        location_id: node.config?.lbsNodeId ?? null,
        certified_ppm: decision.ppm,
        quantity_done_milli: decision.quantityMilli,
        unit: node.config?.uom ?? null,
        as_of: entry.asOfDate,
        certifier: caller.userId,
      },
    });
  }
  deps.logger.info(
    { tenantId: caller.tenantId, projectId, entrySeq: entry.entrySeq, status: input.status },
    'Progress claim decided',
  );
}
