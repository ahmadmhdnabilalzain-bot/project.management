/** A certificate as the consultant and the issuer sign it (`digital-signatures-basic.md`). */
import { canonicalBytes, type IntentCode } from '@pm/signature-core';
import type { WorkflowDecisionOutcome } from '@pm/contracts';
import type { SignableRecord, SignableRecordPort } from '../../signatures/ports.js';
import { TOC_RECORD_TYPE } from '../persistence/toc-schema.js';
import { outstandingItems } from './toc-populations.js';
import * as repository from './toc.repository.js';

const INTENTS: Readonly<Partial<Record<WorkflowDecisionOutcome, readonly IntentCode[]>>> = {
  approved: ['approve_record'],
  revise_and_resubmit: ['return_record'],
};

export const signableToc: SignableRecordPort = {
  recordType: TOC_RECORD_TYPE,
  async load(tx, { recordId, stepId, forUpdate, outcome, commentSha256 }) {
    if (stepId === null) return undefined;
    const row = await repository.findToc(tx, recordId, { lock: forUpdate });
    if (row?.reviewInstanceId == null || row.reviewCycle === null) return undefined;
    const open = await outstandingItems(tx);
    const signed = {
      ref: row.ref,
      roundNo: row.roundNo,
      scope: 'whole',
      issuerKind: row.issuerKind,
      issuerOrgId: row.issuerOrgId,
      completionDate: row.completionDate,
      conditions: row.conditions,
      outstanding: open
        .map(({ id, ref, status }) => ({ id, ref, status }))
        .sort((a, b) => a.id.localeCompare(b.id)),
      outcome,
      commentSha256,
    };
    return {
      recordType: TOC_RECORD_TYPE,
      recordId,
      ref: row.ref,
      projectId: row.projectId,
      rowVersion: row.rowVersion,
      snapshot: canonicalBytes(signed),
      snapshotSchemaVersion: 1,
      attachments: [],
      shown: { revisionNo: row.roundNo, title: null, fileNames: new Map() },
      fullyVisible: true,
      context: {
        workflowInstanceId: row.reviewInstanceId,
        stepId,
        cycle: row.reviewCycle,
        outcome,
      },
      intents: outcome === null ? [] : (INTENTS[outcome] ?? []),
    } satisfies SignableRecord;
  },
};
